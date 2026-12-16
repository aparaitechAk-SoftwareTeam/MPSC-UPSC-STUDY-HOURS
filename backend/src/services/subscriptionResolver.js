const crypto = require('crypto');
const { Subscription, PremiumPlan, Payment, SubscriptionAuditLog, User } = require('../models');

/**
 * Authoritative Single-Service Subscription Resolution
 * Single source of truth across Student Mobile App, /premium/status, requirePremium middleware, and Admin Overview.
 */
class SubscriptionResolver {
  /**
   * Resolves the authoritative subscription state for any user.
   * Preserves full premium access if status is 'active' or 'cancellation_scheduled' with expiryDate > now.
   */
  async resolveUserSubscription(userId) {
    if (!userId) {
      return {
        hasAccess: false,
        isActive: false,
        status: 'none',
        tier: 'free',
        planId: '',
        planName: '',
        startDate: null,
        expiryDate: null,
        daysRemaining: 0,
        message: 'User ID is required'
      };
    }

    const now = new Date();

    // 1. Look for active or cancellation_scheduled subscription with valid expiryDate
    const activeSub = await Subscription.findOne({
      userId,
      status: { $in: ['active', 'cancellation_scheduled'] },
      expiryDate: { $gt: now }
    }).sort({ expiryDate: -1 });

    if (activeSub) {
      const diffMs = new Date(activeSub.expiryDate).getTime() - now.getTime();
      const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

      // Find plan details
      const plan = await PremiumPlan.findOne({ id: activeSub.planId }).catch(() => null);

      // Find associated payment details
      let payment = null;
      if (activeSub.paymentId) {
        payment = await Payment.findOne({
          $or: [{ paymentId: activeSub.paymentId }, { id: activeSub.paymentId }]
        }).catch(() => null);
      }
      if (!payment && activeSub.notes) {
        const orderMatch = activeSub.notes.match(/order_[a-zA-Z0-9_-]+/);
        if (orderMatch) {
          payment = await Payment.findOne({ orderId: orderMatch[0] }).catch(() => null);
        }
      }

      // Synchronize User document
      await User.updateOne(
        { id: userId },
        {
          $set: {
            subscriptionTier: 'premium',
            subscriptionPlan: activeSub.planName,
            subscriptionExpiresAt: activeSub.expiryDate.toISOString()
          }
        }
      ).catch(() => {});

      const isTest =
        payment?.provider === 'mock' ||
        activeSub.grantedBy === 'mock' ||
        activeSub.grantedBy === 'complimentary';

      return {
        hasAccess: true,
        isActive: true,
        status: activeSub.status, // 'active' or 'cancellation_scheduled'
        tier: 'premium',
        planId: activeSub.planId,
        planName: activeSub.planName,
        category: plan?.category || 'premium',
        tag: plan?.tag || 'ACTIVE',
        description: plan?.description || '',
        pricePaid: payment?.amount || plan?.amount || 0,
        currency: payment?.currency || plan?.currency || 'INR',
        startDate: activeSub.startDate,
        expiryDate: activeSub.expiryDate,
        daysRemaining,
        features: plan?.features && plan.features.length > 0 ? plan.features : [
          'Study timer & Pomodoro stopwatch',
          'UPSC & MPSC syllabus checklist',
          'AI Abhyas Mitra mentor',
          'Daily study goals & planner',
          'Cloud backup & multi-device sync'
        ],
        paymentMethod:
          payment?.paymentMethod ||
          (activeSub.grantedBy === 'complimentary' || activeSub.grantedBy === 'admin'
            ? 'complimentary'
            : 'razorpay'),
        paymentId: payment?.paymentId || activeSub.paymentId || 'N/A',
        orderId: payment?.orderId || '',
        transactionId: payment?.paymentId || activeSub.paymentId || 'N/A',
        provider: payment?.provider || (activeSub.grantedBy === 'mock' ? 'mock' : 'razorpay'),
        isTest,
        grantedBy: activeSub.grantedBy,
        subscriptionId: activeSub.id,
        autoRenew: Boolean(activeSub.autoRenew) && activeSub.status === 'active' && activeSub.grantedBy !== 'complimentary' && activeSub.grantedBy !== 'admin',
        cancellationScheduled: activeSub.status === 'cancellation_scheduled'
      };
    }

    // 2. No active subscription: check most recent subscription record
    const recentSub = await Subscription.findOne({
      userId
    }).sort({ updatedAt: -1, createdAt: -1 });

    // Always ensure User document is marked 'free' when no active subscription exists
    await User.updateOne(
      { id: userId },
      { $set: { subscriptionTier: 'free', subscriptionPlan: '', subscriptionExpiresAt: '' } }
    ).catch(() => {});

    if (recentSub) {
      let derivedStatus = recentSub.status;
      if (
        (derivedStatus === 'active' || derivedStatus === 'cancellation_scheduled') &&
        new Date(recentSub.expiryDate) <= now
      ) {
        derivedStatus = 'expired';
        recentSub.status = 'expired';
        await recentSub.save().catch(() => {});
      }

      return {
        hasAccess: false,
        isActive: false,
        status: derivedStatus, // 'expired', 'suspended', 'revoked', 'cancelled'
        tier: 'free',
        planId: recentSub.planId,
        planName: recentSub.planName,
        startDate: recentSub.startDate,
        expiryDate: recentSub.expiryDate,
        daysRemaining: 0,
        subscriptionId: recentSub.id,
        message: `Subscription is ${derivedStatus}`
      };
    }

    // 3. User with no prior subscriptions
    return {
      hasAccess: false,
      isActive: false,
      status: 'none',
      tier: 'free',
      planId: '',
      planName: '',
      startDate: null,
      expiryDate: null,
      daysRemaining: 0,
      message: 'No active Premium subscription'
    };
  }

  /**
   * Schedule cancellation of auto-renewal.
   * Stops auto-renewal while preserving student's paid premium benefits until the expiry date.
   */
  async cancelSubscription({ userId, reason, userEmail, userName }) {
    if (!userId) {
      throw new Error('User ID is required to cancel subscription');
    }

    const now = new Date();
    const activeSub = await Subscription.findOne({
      userId,
      status: 'active',
      expiryDate: { $gt: now }
    }).sort({ expiryDate: -1 });

    if (!activeSub) {
      // Check if already cancellation_scheduled
      const alreadyScheduled = await Subscription.findOne({
        userId,
        status: 'cancellation_scheduled',
        expiryDate: { $gt: now }
      });
      if (alreadyScheduled) {
        return {
          success: true,
          alreadyCancelled: true,
          subscription: alreadyScheduled,
          message: 'Subscription cancellation is already scheduled. You retain full access until ' + new Date(alreadyScheduled.expiryDate).toLocaleDateString()
        };
      }
      throw new Error('No active subscription found to cancel');
    }

    const prevStatus = activeSub.status;
    activeSub.status = 'cancellation_scheduled';
    activeSub.autoRenew = false;
    activeSub.metadata = {
      ...(activeSub.metadata || {}),
      cancelledAt: new Date().toISOString(),
      cancellationReason: reason || 'Student requested auto-renewal stop'
    };
    activeSub.notes = (activeSub.notes ? activeSub.notes + ' | ' : '') + `Cancellation scheduled: ${reason || 'User requested'}`;
    await activeSub.save();

    // Ensure no secondary active subscription remains active for this user
    await Subscription.updateMany(
      { userId, id: { $ne: activeSub.id }, status: 'active' },
      { $set: { status: 'cancellation_scheduled', autoRenew: false, updatedAt: new Date() } }
    ).catch(() => {});

    // Create Audit Log
    const auditLog = new SubscriptionAuditLog({
      id: `audit_cncl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      subscriptionId: activeSub.id,
      userId,
      userEmail: userEmail || activeSub.userEmail || '',
      adminId: userId, // Initiated by user
      adminEmail: userEmail || activeSub.userEmail || 'student@abhyas.app',
      action: 'cancel',
      previousStatus: prevStatus,
      newStatus: 'cancellation_scheduled',
      reason: reason || 'Student stopped subscription auto-renewal',
      notes: `Access preserved until expiry: ${activeSub.expiryDate.toISOString()}`
    });
    await auditLog.save().catch(() => {});

    return {
      success: true,
      subscription: activeSub,
      expiryDate: activeSub.expiryDate,
      message: `Auto-renewal cancelled successfully. You will maintain full premium access until ${new Date(activeSub.expiryDate).toLocaleDateString()}.`
    };
  }

  /**
   * Reactivate a subscription that had cancellation scheduled
   */
  async reactivateSubscription({ userId }) {
    if (!userId) {
      throw new Error('User ID is required');
    }

    const now = new Date();
    const scheduledSub = await Subscription.findOne({
      userId,
      status: 'cancellation_scheduled',
      expiryDate: { $gt: now }
    }).sort({ expiryDate: -1 });

    if (!scheduledSub) {
      throw new Error('No scheduled cancellation subscription found to reactivate');
    }

    scheduledSub.status = 'active';
    scheduledSub.autoRenew = true;
    scheduledSub.notes = (scheduledSub.notes ? scheduledSub.notes + ' | ' : '') + 'Reactivated by student';
    await scheduledSub.save();

    const auditLog = new SubscriptionAuditLog({
      id: `audit_react_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      subscriptionId: scheduledSub.id,
      userId,
      userEmail: scheduledSub.userEmail || '',
      adminId: userId,
      adminEmail: scheduledSub.userEmail || 'student@abhyas.app',
      action: 'reactivate',
      previousStatus: 'cancellation_scheduled',
      newStatus: 'active',
      reason: 'Student resumed auto-renewal'
    });
    await auditLog.save().catch(() => {});

    return {
      success: true,
      subscription: scheduledSub,
      message: 'Subscription auto-renewal reactivated successfully.'
    };
  }
}

module.exports = new SubscriptionResolver();
