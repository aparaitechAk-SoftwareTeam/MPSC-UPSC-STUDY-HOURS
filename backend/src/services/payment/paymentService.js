const crypto = require('crypto');
const mockProvider = require('./mockPaymentProvider');
const razorpayProvider = require('./razorpayProvider');
const { PremiumPlan, Payment, Subscription, SubscriptionAuditLog, User, Notification } = require('../../models');

class PaymentService {
  getProvider() {
    const providerName = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
    if (providerName === 'razorpay') {
      return razorpayProvider;
    }
    throw new Error('Payment provider is not configured correctly. Set PAYMENT_PROVIDER=razorpay.');
  }

  /**
   * Helper to execute queries with Mongoose or fallback
   */
  async findPlanById(planId, { activeOnly = false } = {}) {
    if (!planId) return null;
    const baseFilter = activeOnly ? { isActive: true } : {};
    let plan = await PremiumPlan.findOne({ id: planId, ...baseFilter });
    if (!plan) {
      const escaped = String(planId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      plan = await PremiumPlan.findOne({
        ...baseFilter,
        isActive: true,
        $or: [
          { category: String(planId).toLowerCase() },
          { id: { $regex: new RegExp(`^${escaped}$`, 'i') } }
        ]
      });
    }
    return plan;
  }

  /**
   * Validate an offer document and return discounted amount in paise if applicable
   */
  async resolveOfferForOrder(offerId, plan) {
    if (!offerId) return null;
    const offer = await Notification.findOne({ id: String(offerId), announcementType: 'offer' });
    if (!offer) {
      throw new Error('Selected offer was not found');
    }
    if (offer.isActive === false) {
      throw new Error('This offer is no longer active');
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    if (offer.validFrom && String(offer.validFrom).slice(0, 10) > todayStr) {
      throw new Error('This offer is not yet active');
    }
    if (offer.validUntil && String(offer.validUntil).slice(0, 10) < todayStr) {
      throw new Error('This offer has expired');
    }
    if (offer.planId && String(offer.planId).trim() && String(offer.planId).trim() !== plan.id) {
      throw new Error('This offer is not valid for the selected plan');
    }
    const offerPriceInr = offer.offerPrice != null ? Number(offer.offerPrice) : null;
    if (offerPriceInr == null || Number.isNaN(offerPriceInr) || offerPriceInr <= 0) {
      return null;
    }
    return {
      offer,
      amountPaise: Math.round(offerPriceInr * 100),
      originalAmountPaise:
        offer.originalPrice != null && Number(offer.originalPrice) > 0
          ? Math.round(Number(offer.originalPrice) * 100)
          : plan.amount
    };
  }

  /**
   * Create a new payment order
   * Validates amount server-side from the plan record (and active offer if provided).
   */
  async createOrder({ user, planId, offerId }) {
    if (!user || !user.id) {
      throw new Error('User authentication required to initiate payment');
    }

    const plan = await this.findPlanById(planId, { activeOnly: true });
    if (!plan) {
      throw new Error(`Plan "${planId}" not found`);
    }

    if (!plan.isActive) {
      throw new Error(`Plan "${plan.name}" is currently inactive`);
    }

    const offerResolution = offerId ? await this.resolveOfferForOrder(offerId, plan) : null;
    const finalAmountPaise = offerResolution ? offerResolution.amountPaise : plan.amount;

    const provider = this.getProvider();
    const orderData = await provider.createOrder({
      plan,
      user,
      amount: finalAmountPaise, // Server-enforced price in paise
      currency: plan.currency || 'INR'
    });

    const paymentRecordId = `pay_rec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Create Payment record in DB
    const payment = new Payment({
      id: paymentRecordId,
      userId: user.id,
      userEmail: user.email || '',
      userName: user.name || '',
      planId: plan.id,
      planName: plan.name,
      orderId: orderData.orderId,
      amount: finalAmountPaise,
      currency: plan.currency || 'INR',
      status: 'created',
      provider: provider.name,
      metadata: {
        durationDays: plan.durationDays,
        category: plan.category,
        ...(offerResolution
          ? {
              offerId: offerResolution.offer.id,
              offerTitle: offerResolution.offer.offerTitle || offerResolution.offer.title,
              originalAmount: offerResolution.originalAmountPaise,
              appliedOfferPrice: offerResolution.offer.offerPrice
            }
          : {})
      }
    });

    await payment.save();

    return {
      orderId: orderData.orderId,
      amount: finalAmountPaise,
      currency: plan.currency || 'INR',
      keyId: orderData.keyId,
      provider: provider.name,
      offerId: offerResolution ? offerResolution.offer.id : null,
      plan: {
        id: plan.id,
        name: plan.name,
        durationDays: plan.durationDays,
        amount: finalAmountPaise,
        originalAmount: offerResolution ? offerResolution.originalAmountPaise : plan.amount,
        currency: plan.currency || 'INR'
      }
    };
  }

  /**
   * Verify and complete payment idempotently
   */
  async verifyPayment({ user, orderId, paymentId, signature, paymentMethod }) {
    if (!orderId) {
      throw new Error('orderId is required for payment verification');
    }

    const payment = await Payment.findOne({ orderId });
    if (!payment) {
      throw new Error(`Order "${orderId}" not found in payment records`);
    }

    // Verify ownership
    if (payment.userId !== user.id && user.role !== 'admin') {
      throw new Error('Unauthorized: Payment belongs to another user account');
    }

    // Idempotency: Return success only when a valid active subscription exists.
    if (payment.status === 'success') {
      const existingSub = await Subscription.findOne({
        userId: payment.userId,
        $or: [
          ...(payment.paymentId ? [{ paymentId: payment.paymentId }] : []),
          { planId: payment.planId }
        ],
        status: { $in: ['active', 'cancellation_scheduled'] },
        expiryDate: { $gt: new Date() }
      }).sort({ expiryDate: -1 });

      if (!existingSub) {
        return {
          success: false,
          status: 'subscription_missing',
          failureReason: 'This payment was already processed, but no active subscription was found. Please contact support. Do not make another payment.',
          orderId: payment.orderId
        };
      }

      const existingUserDoc = await User.findOne({ id: payment.userId }).catch(() => null);
      return {
        success: true,
        alreadyProcessed: true,
        payment,
        subscription: existingSub,
        user: existingUserDoc ? existingUserDoc.toPublicJSON() : null,
        message: 'Payment was already verified and subscription is active.'
      };
    }

    const provider = this.getProvider();
    const verification = await provider.verifyPayment({
      orderId,
      paymentId: paymentId || payment.paymentId,
      signature,
      expectedAmount: payment.amount,
      expectedCurrency: payment.currency || 'INR',
      paymentMethod
    });

    if (!verification.success) {
      payment.status = verification.status || 'failed';
      payment.failureReason = verification.failureReason || 'Payment verification failed';
      payment.paymentId = verification.paymentId || paymentId || '';
      if (paymentMethod || verification.paymentMethod) {
        payment.paymentMethod = paymentMethod || verification.paymentMethod;
      }
      await payment.save();

      return {
        success: false,
        status: payment.status,
        failureReason: payment.failureReason,
        orderId: payment.orderId
      };
    }

    // Prevent reusing a paymentId across different orders
    const verifiedPaymentId = verification.paymentId || paymentId;
    if (verifiedPaymentId) {
      const reusedPayment = await Payment.findOne({
        paymentId: verifiedPaymentId,
        orderId: { $ne: orderId },
        status: 'success'
      });
      if (reusedPayment) {
        return {
          success: false,
          status: 'failed',
          failureReason: 'Payment ID has already been applied to another order.',
          orderId: payment.orderId
        };
      }
    }

    // Atomically claim the payment record so concurrent verifications cannot create duplicate subscriptions
    const claimedPayment = await Payment.findOneAndUpdate(
      { orderId, status: { $ne: 'success' } },
      {
        $set: {
          status: 'success',
          paymentId: verifiedPaymentId,
          ...(paymentMethod || verification.paymentMethod
            ? { paymentMethod: paymentMethod || verification.paymentMethod }
            : {})
        }
      },
      { returnDocument: 'after' }
    );

    if (!claimedPayment) {
      const findMatchingSub = async () =>
        Subscription.findOne({
          userId: payment.userId,
          $or: [
            ...(verifiedPaymentId ? [{ paymentId: verifiedPaymentId }] : []),
            { planId: payment.planId }
          ],
          status: { $in: ['active', 'cancellation_scheduled'] },
          expiryDate: { $gt: new Date() }
        }).sort({ expiryDate: -1 });

      let existingSub = await findMatchingSub();
      if (!existingSub) {
        await new Promise((r) => setTimeout(r, 150));
        existingSub = await findMatchingSub();
      }

      if (existingSub) {
        const existingUserDoc = await User.findOne({ id: payment.userId }).catch(() => null);
        return {
          success: true,
          alreadyProcessed: true,
          status: 'success',
          payment: await Payment.findOne({ orderId }) || payment,
          subscription: existingSub,
          user: existingUserDoc ? existingUserDoc.toPublicJSON() : null,
          expiryDate: existingSub.expiryDate ? new Date(existingSub.expiryDate).toISOString() : undefined,
          message: 'Payment was already verified and subscription is active.'
        };
      }
      return {
        success: false,
        status: 'subscription_missing',
        failureReason: 'Payment was already claimed concurrently. Please refresh your subscription status.',
        orderId: payment.orderId
      };
    }

    const activePaymentDoc = claimedPayment;
    if (verifiedPaymentId) {
      const existingForPayment = await Subscription.findOne({
        userId: activePaymentDoc.userId,
        paymentId: verifiedPaymentId
      });
      if (existingForPayment) {
        const existingUserDoc = await User.findOne({ id: payment.userId }).catch(() => null);
        return {
          success: true,
          alreadyProcessed: true,
          status: 'success',
          payment: activePaymentDoc,
          subscription: existingForPayment,
          user: existingUserDoc ? existingUserDoc.toPublicJSON() : null,
          expiryDate: existingForPayment.expiryDate ? new Date(existingForPayment.expiryDate).toISOString() : undefined,
          message: 'Payment was already verified and subscription is active.'
        };
      }
    }

    // Activate or extend subscription
    const plan = await this.findPlanById(payment.planId);
    const durationDays = (plan && plan.durationDays) || payment.metadata?.durationDays || 30;

    // Check if user already has an active or cancellation_scheduled subscription
    const activeSub = await Subscription.findOne({
      userId: payment.userId,
      status: { $in: ['active', 'cancellation_scheduled'] },
      expiryDate: { $gt: new Date() }
    }).sort({ expiryDate: -1 });

    let startDate = new Date();
    let expiryDate = new Date();

    if (activeSub && new Date(activeSub.expiryDate) > new Date()) {
      // Extend from current expiry date and supersede prior active record cleanly
      startDate = new Date(activeSub.startDate);
      expiryDate = new Date(activeSub.expiryDate);
      expiryDate.setDate(expiryDate.getDate() + durationDays);
    } else {
      // New subscription starting now
      expiryDate.setDate(expiryDate.getDate() + durationDays);
    }

    const subId = `sub_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const subscription = new Subscription({
      id: subId,
      userId: activePaymentDoc.userId,
      userEmail: activePaymentDoc.userEmail,
      userName: activePaymentDoc.userName,
      planId: activePaymentDoc.planId,
      planName: activePaymentDoc.planName,
      paymentId: verifiedPaymentId || activePaymentDoc.paymentId,
      status: 'active',
      startDate,
      expiryDate,
      grantedBy: provider.name === 'mock' ? 'mock' : 'payment',
      notes: `Activated via ${provider.name} payment: ${activePaymentDoc.orderId}`
    });

    await subscription.save();

    if (activeSub) {
      await Subscription.updateMany(
        {
          userId: payment.userId,
          id: { $ne: subId },
          status: { $in: ['active', 'cancellation_scheduled'] }
        },
        {
          $set: {
            status: 'expired',
            notes: `Extended into ${subId} via order ${activePaymentDoc.orderId}`,
            updatedAt: new Date()
          }
        }
      ).catch(() => {});
    }

    // Synchronize User model
    const userDoc = await User.findOne({ id: payment.userId });
    if (userDoc) {
      userDoc.subscriptionTier = 'premium';
      userDoc.subscriptionPlan = payment.planName;
      userDoc.subscriptionExpiresAt = expiryDate.toISOString();
      await userDoc.save();
    }

    return {
      success: true,
      status: 'success',
      payment: activePaymentDoc,
      subscription,
      expiryDate: expiryDate.toISOString(),
      user: userDoc ? userDoc.toPublicJSON() : null
    };
  }

  /**
   * Refund payment and revoke associated subscription access
   */
  async refundPayment({ paymentId, amount, reason, adminUser }) {
    if (!paymentId) {
      throw new Error('paymentId is required for refund processing');
    }

    const payment = await Payment.findOne({
      $or: [{ id: paymentId }, { paymentId: paymentId }, { orderId: paymentId }]
    });

    if (!payment) {
      throw new Error(`Payment record "${paymentId}" not found`);
    }

    if (payment.status === 'refunded') {
      return {
        success: true,
        alreadyRefunded: true,
        payment,
        message: 'Payment was already refunded.'
      };
    }

    if (payment.status !== 'success') {
      throw new Error(
        `Cannot refund payment with status "${payment.status}". Only completed transactions can be refunded.`
      );
    }

    const provider = payment.provider === 'razorpay' ? razorpayProvider : mockProvider;
    const refundRes = await provider.refundPayment({
      paymentId: payment.paymentId,
      amount: amount || payment.amount,
      notes: {
        reason: reason || 'Admin initiated refund',
        adminId: adminUser?.id || 'admin'
      }
    });

    const refundAmount = Number(refundRes.amount || amount || payment.amount);
    const totalRefundedSoFar = (Number(payment.refundAmount) || 0) + refundAmount;
    const isPartialRefund = totalRefundedSoFar < Number(payment.amount || 0);
    payment.status = isPartialRefund ? 'partially_refunded' : 'refunded';
    payment.refundId = refundRes.refundId || `rfnd_${Date.now()}`;
    payment.refundAmount = totalRefundedSoFar;
    payment.refundReason = reason || 'Admin requested refund';
    await payment.save();

    if (!isPartialRefund) {
      // Revoke ONLY the subscription explicitly associated with this payment on full refund
      const escapedOrderId = payment.orderId ? String(payment.orderId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
      const orConditions = [];
      if (payment.paymentId) orConditions.push({ paymentId: payment.paymentId });
      if (escapedOrderId) orConditions.push({ notes: { $regex: escapedOrderId } });
      if (payment.id) orConditions.push({ 'metadata.paymentId': payment.id });

      const activeSubs = orConditions.length > 0
        ? await Subscription.find({
            userId: payment.userId,
            status: { $in: ['active', 'cancellation_scheduled'] },
            $or: orConditions
          })
        : [];

      for (const sub of activeSubs) {
        sub.status = 'revoked';
        sub.notes = (sub.notes ? sub.notes + ' | ' : '') + `Refund processed (${payment.refundId})`;
        await sub.save();
      }
    }

    // Check if user has other active subscriptions
    const otherActiveSub = await Subscription.findOne({
      userId: payment.userId,
      status: 'active',
      expiryDate: { $gt: new Date() }
    }).sort({ expiryDate: -1 });

    const userDoc = await User.findOne({ id: payment.userId });
    if (userDoc) {
      if (otherActiveSub) {
        userDoc.subscriptionTier = 'premium';
        userDoc.subscriptionPlan = otherActiveSub.planName;
        userDoc.subscriptionExpiresAt = otherActiveSub.expiryDate.toISOString();
      } else {
        userDoc.subscriptionTier = 'free';
        userDoc.subscriptionPlan = '';
        userDoc.subscriptionExpiresAt = '';
      }
      await userDoc.save();
    }

    // Write audit log
    const auditLog = new SubscriptionAuditLog({
      id: `audit_rfnd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      subscriptionId: activeSubs[0]?.id || '',
      userId: payment.userId,
      userEmail: payment.userEmail,
      adminId: adminUser?.id || 'admin',
      adminEmail: adminUser?.email || 'admin@abhyas.app',
      action: 'refund',
      previousStatus: 'success',
      newStatus: 'refunded',
      notes: `Refunded ₹${((refundAmount || payment.amount) / 100).toFixed(2)}. Reason: ${reason || 'Admin refund'}`
    });
    await auditLog.save();

    return {
      success: true,
      payment,
      refund: refundRes
    };
  }

  /**
   * Handle Razorpay webhook event with signature verification & deduplication
   */
  async handleWebhookEvent({ rawBody, signature, event, headerEventId }) {
    const provider = razorpayProvider;

    // Verify webhook cryptographic signature
    const isValid = provider.verifyWebhookSignature(rawBody, signature);
    if (!isValid) {
      throw new Error('Invalid Razorpay webhook signature');
    }

    const payload = typeof event === 'object' && event !== null ? event : JSON.parse(rawBody.toString('utf8'));
    const eventId = headerEventId || payload.id || `evt_${crypto.createHash('sha256').update(String(rawBody)).digest('hex').slice(0, 16)}`;
    const eventType = payload.event;
    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const refundEntity = payload.payload?.refund?.entity;

    // Deduplication check: check if event already recorded
    const dedupClauses = [{ 'metadata.processedWebhookEvents': eventId }];
    if (paymentEntity?.id) {
      dedupClauses.push({ paymentId: paymentEntity.id });
    }
    const existingPayment = await Payment.findOne({ $or: dedupClauses });

    if ((eventType === 'payment.captured' || eventType === 'order.paid') && existingPayment?.status === 'success') {
      return { success: true, message: 'Event already processed', duplicate: true, eventId };
    }

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const paymentId = paymentEntity?.id || '';
      const existingOrder = orderId ? await Payment.findOne({ orderId }) : null;
      if (!existingOrder) {
        return { success: true, ignored: true, reason: 'Order not found locally', event: eventType, eventId };
      }

      if (paymentEntity) {
        if (paymentEntity.status && paymentEntity.status !== 'captured') {
          throw new Error(`Webhook payment "${paymentId}" status is "${paymentEntity.status}", expected "captured"`);
        }
        if (
          typeof paymentEntity.amount === 'number' &&
          Number(existingOrder.amount) > 0 &&
          paymentEntity.amount !== Number(existingOrder.amount)
        ) {
          throw new Error('Webhook payment amount mismatch');
        }
      }

      const claimed = await Payment.findOneAndUpdate(
        { orderId, status: { $ne: 'success' } },
        {
          $set: {
            status: 'success',
            ...(paymentId ? { paymentId } : {}),
            paymentMethod: paymentEntity?.method || 'razorpay'
          },
          $addToSet: { 'metadata.processedWebhookEvents': eventId }
        },
        { returnDocument: 'after' }
      );

      if (claimed) {
        const plan = await this.findPlanById(claimed.planId);
        const durationDays = (plan && plan.durationDays) || claimed.metadata?.durationDays || 30;
        const activeSub = await Subscription.findOne({
          userId: claimed.userId,
          status: { $in: ['active', 'cancellation_scheduled'] },
          expiryDate: { $gt: new Date() }
        }).sort({ expiryDate: -1 });

        let startDate = new Date();
        let expiryDate = new Date();
        if (activeSub && new Date(activeSub.expiryDate) > new Date()) {
          startDate = new Date(activeSub.startDate);
          expiryDate = new Date(activeSub.expiryDate);
          expiryDate.setDate(expiryDate.getDate() + durationDays);
        } else {
          expiryDate.setDate(expiryDate.getDate() + durationDays);
        }

        const subId = `sub_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const sub = new Subscription({
          id: subId,
          userId: claimed.userId,
          userEmail: claimed.userEmail,
          userName: claimed.userName,
          planId: claimed.planId,
          planName: claimed.planName,
          paymentId: paymentId || claimed.paymentId,
          status: 'active',
          startDate,
          expiryDate,
          grantedBy: 'webhook',
          notes: `Activated via Razorpay webhook: ${eventId}`
        });
        await sub.save();

        if (activeSub) {
          await Subscription.updateMany(
            {
              userId: claimed.userId,
              id: { $ne: subId },
              status: { $in: ['active', 'cancellation_scheduled'] }
            },
            {
              $set: {
                status: 'expired',
                notes: `Extended into ${subId} via webhook ${eventId}`,
                updatedAt: new Date()
              }
            }
          ).catch(() => {});
        }

        const userDoc = await User.findOne({ id: claimed.userId });
        if (userDoc) {
          userDoc.subscriptionTier = 'premium';
          userDoc.subscriptionPlan = claimed.planName;
          userDoc.subscriptionExpiresAt = expiryDate.toISOString();
          await userDoc.save();
        }
      }
    } else if (eventType === 'payment.failed') {
      const orderId = paymentEntity?.order_id;
      const payment = orderId ? await Payment.findOne({ orderId }) : null;
      if (payment && payment.status !== 'success') {
        payment.status = 'failed';
        payment.paymentId = paymentEntity?.id || '';
        payment.failureReason = paymentEntity?.error_description || 'Payment failed';
        await payment.save();
      }
    } else if (eventType === 'refund.processed') {
      const paymentId = refundEntity?.payment_id || paymentEntity?.id;
      if (paymentId) {
        const payment = await Payment.findOne({ paymentId });
        if (payment && payment.status !== 'refunded') {
          const refundAmt = Number(refundEntity?.amount || payment.amount);
          const totalRefunded = (Number(payment.refundAmount) || 0) + refundAmt;
          const isPartial = totalRefunded < Number(payment.amount || 0);
          payment.status = isPartial ? 'partially_refunded' : 'refunded';
          payment.refundId = refundEntity?.id || '';
          payment.refundAmount = totalRefunded;
          await payment.save();

          if (!isPartial) {
            await Subscription.updateMany(
              { paymentId, status: { $in: ['active', 'cancellation_scheduled'] } },
              { $set: { status: 'revoked', notes: `Revoked via Razorpay webhook refund: ${refundEntity?.id}` } }
            );

            const otherActiveSub = await Subscription.findOne({
              userId: payment.userId,
              status: { $in: ['active', 'cancellation_scheduled'] },
              expiryDate: { $gt: new Date() }
            }).sort({ expiryDate: -1 });

            const userDoc = await User.findOne({ id: payment.userId });
            if (userDoc) {
              if (otherActiveSub) {
                userDoc.subscriptionTier = 'premium';
                userDoc.subscriptionPlan = otherActiveSub.planName;
                userDoc.subscriptionExpiresAt = otherActiveSub.expiryDate.toISOString();
              } else {
                userDoc.subscriptionTier = 'free';
                userDoc.subscriptionPlan = '';
                userDoc.subscriptionExpiresAt = '';
              }
              await userDoc.save();
            }
          }
        }
      }
    }

    return { success: true, event: eventType, eventId };
  }
}

module.exports = new PaymentService();
