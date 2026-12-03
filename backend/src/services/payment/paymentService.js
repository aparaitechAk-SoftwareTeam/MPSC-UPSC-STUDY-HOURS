const crypto = require('crypto');
const mockProvider = require('./mockPaymentProvider');
const razorpayProvider = require('./razorpayProvider');
const { PremiumPlan, Payment, Subscription, SubscriptionAuditLog, User, Notification } = require('../../models');

class PaymentService {
  getProvider() {
    const providerName = (process.env.PAYMENT_PROVIDER || 'mock').toLowerCase();
    if (providerName === 'razorpay') {
      return razorpayProvider;
    }
    return mockProvider;
  }

  /**
   * Helper to execute queries with Mongoose or fallback
   */
  async findPlanById(planId) {
    if (!planId) return null;
    let plan = await PremiumPlan.findOne({ id: planId });
    if (!plan) {
      plan = await PremiumPlan.findOne({
        $or: [
          { category: String(planId).toUpperCase() },
          { id: { $regex: new RegExp(String(planId), 'i') } }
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

    const plan = await this.findPlanById(planId);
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
  async verifyPayment({ user, orderId, paymentId, signature, simulatedResult = 'success', paymentMethod }) {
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

    // Idempotency: If already verified successfully, return existing subscription
    if (payment.status === 'success') {
      const existingSub = await Subscription.findOne({
        userId: payment.userId,
        planId: payment.planId,
        status: 'active'
      });
      return {
        success: true,
        alreadyProcessed: true,
        payment,
        subscription: existingSub,
        message: 'Payment was already verified and subscription is active.'
      };
    }

    const provider = this.getProvider();
    const verification = await provider.verifyPayment({
      orderId,
      paymentId: paymentId || payment.paymentId,
      signature,
      simulatedResult,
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

    // Mark payment as success
    payment.status = 'success';
    payment.paymentId = verification.paymentId || paymentId;
    if (paymentMethod || verification.paymentMethod) {
      payment.paymentMethod = paymentMethod || verification.paymentMethod;
    }
    await payment.save();

    // Activate or extend subscription
    const plan = await this.findPlanById(payment.planId);
    const durationDays = (plan && plan.durationDays) || payment.metadata?.durationDays || 30;

    // Check if user already has an active subscription for this or any plan
    const activeSub = await Subscription.findOne({
      userId: payment.userId,
      status: 'active',
      expiryDate: { $gt: new Date() }
    }).sort({ expiryDate: -1 });

    let startDate = new Date();
    let expiryDate = new Date();

    if (activeSub && new Date(activeSub.expiryDate) > new Date()) {
      // Extend from current expiry date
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
      userId: payment.userId,
      userEmail: payment.userEmail,
      userName: payment.userName,
      planId: payment.planId,
      planName: payment.planName,
      paymentId: payment.paymentId,
      status: 'active',
      startDate,
      expiryDate,
      grantedBy: provider.name === 'mock' ? 'mock' : 'payment',
      notes: `Activated via ${provider.name} payment: ${payment.orderId}`
    });

    await subscription.save();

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
      payment,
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

    const refundAmount = refundRes.amount || amount || payment.amount;
    payment.status = 'refunded';
    payment.refundId = refundRes.refundId || `rfnd_${Date.now()}`;
    payment.refundAmount = refundAmount;
    payment.refundReason = reason || 'Admin requested refund';
    await payment.save();

    // Revoke ONLY the subscription explicitly associated with this payment
    const orConditions = [];
    if (payment.paymentId) orConditions.push({ paymentId: payment.paymentId });
    if (payment.orderId) orConditions.push({ notes: { $regex: payment.orderId } });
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
  async handleWebhookEvent({ rawBody, signature, event }) {
    const provider = razorpayProvider;

    // Verify webhook cryptographic signature
    const isValid = provider.verifyWebhookSignature(rawBody, signature);
    if (!isValid) {
      throw new Error('Invalid Razorpay webhook signature');
    }

    const payload = typeof event === 'object' && event !== null ? event : JSON.parse(rawBody.toString('utf8'));
    const eventId = payload.id || `evt_${Date.now()}`;
    const eventType = payload.event;
    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const refundEntity = payload.payload?.refund?.entity;

    // Deduplication check: check if event already recorded
    const existingPayment = await Payment.findOne({
      $or: [
        { 'metadata.processedWebhookEvents': eventId },
        { paymentId: paymentEntity?.id }
      ]
    });

    if (eventType === 'payment.captured' && existingPayment?.status === 'success') {
      return { success: true, message: 'Event already processed', duplicate: true };
    }

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const paymentId = paymentEntity?.id;
      let payment = await Payment.findOne({ orderId });

      if (payment && payment.status !== 'success') {
        payment.status = 'success';
        payment.paymentId = paymentId;
        payment.paymentMethod = paymentEntity?.method || 'razorpay';
        if (!payment.metadata) payment.metadata = {};
        if (!payment.metadata.processedWebhookEvents) payment.metadata.processedWebhookEvents = [];
        payment.metadata.processedWebhookEvents.push(eventId);
        await payment.save();

        const plan = await this.findPlanById(payment.planId);
        const durationDays = (plan && plan.durationDays) || payment.metadata?.durationDays || 30;

        let expiryDate = new Date();
        expiryDate.setDate(expiryDate.getDate() + durationDays);

        const sub = new Subscription({
          id: `sub_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          userId: payment.userId,
          userEmail: payment.userEmail,
          userName: payment.userName,
          planId: payment.planId,
          planName: payment.planName,
          paymentId,
          status: 'active',
          startDate: new Date(),
          expiryDate,
          grantedBy: 'webhook',
          notes: `Activated via Razorpay webhook: ${eventId}`
        });
        await sub.save();

        const userDoc = await User.findOne({ id: payment.userId });
        if (userDoc) {
          userDoc.subscriptionTier = 'premium';
          userDoc.subscriptionPlan = payment.planName;
          userDoc.subscriptionExpiresAt = expiryDate.toISOString();
          await userDoc.save();
        }
      }
    } else if (eventType === 'payment.failed') {
      const orderId = paymentEntity?.order_id;
      const payment = await Payment.findOne({ orderId });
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
          payment.status = 'refunded';
          payment.refundId = refundEntity?.id || '';
          payment.refundAmount = refundEntity?.amount || payment.amount;
          await payment.save();

          await Subscription.updateMany(
            { paymentId, status: 'active' },
            { $set: { status: 'revoked', notes: `Revoked via Razorpay webhook refund: ${refundEntity?.id}` } }
          );

          const userDoc = await User.findOne({ id: payment.userId });
          if (userDoc) {
            userDoc.subscriptionTier = 'free';
            userDoc.subscriptionPlan = '';
            userDoc.subscriptionExpiresAt = '';
            await userDoc.save();
          }
        }
      }
    }

    return { success: true, event: eventType, eventId };
  }
}

module.exports = new PaymentService();
