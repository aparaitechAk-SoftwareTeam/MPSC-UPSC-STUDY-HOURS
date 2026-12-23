const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { PremiumPlan, Payment, Subscription, SubscriptionAuditLog, User } = require('../models');
const paymentService = require('../services/payment/paymentService');
const subscriptionResolver = require('../services/subscriptionResolver');
const { requirePremium } = require('../middleware/premiumAuth');

// Default initial plans seeder
const DEFAULT_PLANS = [
  {
    id: 'plan_basic',
    name: 'Basic Monthly Pass',
    description: '1 Month Starter Billing for focused daily preparation',
    amount: 99900, // 999 INR in paise
    currency: 'INR',
    durationDays: 30,
    tag: 'STARTER',
    category: 'basic',
    isActive: true,
    features: [
      'Study timer & Pomodoro stopwatch',
      'UPSC & MPSC syllabus checklist',
      'Daily study goals & planner',
      '30-Day study streak & analytics',
      'AI Abhyas Mitra (20 doubts / day)',
      'Basic reminder notifications'
    ]
  },
  {
    id: 'plan_standard',
    name: 'Standard 6-Month Sprint',
    description: '6 Months Preparation Sprint for comprehensive revision',
    amount: 199900, // 1,999 INR in paise
    currency: 'INR',
    durationDays: 180,
    tag: 'POPULAR',
    category: 'standard',
    isActive: true,
    features: [
      'Everything in Basic Pass',
      'Unlimited study session history',
      'Advanced weekly & monthly analytics',
      'Custom daily & weekly study targets',
      'Smart study planner & routines',
      'AI Abhyas Mitra (60 doubts / day)',
      'Cloud backup & multi-device sync',
      'Downloadable PDF study reports'
    ]
  },
  {
    id: 'plan_premium',
    name: 'Premium Officer All-Access',
    description: '12 Months Annual All-Access Pass with VIP Mentorship',
    amount: 299900, // 2,999 INR in paise
    currency: 'INR',
    durationDays: 365,
    tag: '★ BEST VALUE – SAVE 75%',
    category: 'premium',
    isActive: true,
    features: [
      'Everything in Standard & Basic Pass',
      'Unlimited 24/7 AI Abhyas Mitra mentor',
      'AI GS Mains Answer Evaluation & rubric',
      '25+ Years solved Prelims & Mains PYQs',
      'High-res offline Mindmaps & PDFs',
      'Annual performance reports & heatmaps',
      'Zen focus binaural study beats',
      'Priority VIP Mentor Helpdesk (< 2 hrs)'
    ]
  }
];

async function ensureDefaultPlans() {
  try {
    const count = await PremiumPlan.countDocuments();
    if (count === 0) {
      console.log('[Premium] Seeding initial subscription plans...');
      for (const p of DEFAULT_PLANS) {
        await PremiumPlan.create(p);
      }
      console.log('[Premium] Initial plans successfully seeded.');
    }
  } catch (err) {
    console.warn('[Premium] Plans check/seed notice:', err.message);
  }
}

// -------------------------------------------------------------
// STUDENT PREMIUM APIs
// -------------------------------------------------------------

/**
 * GET /api/premium/plans
 * Public / Authenticated: Returns all active subscription plans
 */
router.get('/premium/plans', async (req, res) => {
  try {
    let plans = await PremiumPlan.find({ isActive: true }).sort({ amount: 1 });
    if (plans.length === 0) {
      await ensureDefaultPlans();
      plans = await PremiumPlan.find({ isActive: true }).sort({ amount: 1 });
    }
    return res.json({
      success: true,
      plans: plans.map((p) => p.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load subscription plans: ' + err.message });
  }
});

/**
 * GET /api/premium/status
 * Authoritative check of the user's subscription status, tier, features, and expiry.
 * Direct single source of truth from MongoDB Subscription collection via SubscriptionResolver.
 */
router.get('/premium/status', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const status = await subscriptionResolver.resolveUserSubscription(req.user.id);
    return res.json(status);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch subscription status: ' + err.message });
  }
});

/**
 * GET /api/premium/active-subscription
 * Returns the student's active subscription details for the My Active Plan section
 */
router.get('/premium/active-subscription', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const resolution = await subscriptionResolver.resolveUserSubscription(req.user.id);
    return res.json({
      success: true,
      hasActivePlan: resolution.isActive,
      subscription: resolution.isActive ? resolution : null,
      status: resolution.status,
      tier: resolution.tier
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch active subscription: ' + err.message });
  }
});

/**
 * POST /api/premium/cancel-subscription
 * Scheduled cancellation: stops auto-renewal while preserving benefits until current expiry date.
 */
router.post('/premium/cancel-subscription', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { reason } = req.body || {};
    const result = await subscriptionResolver.cancelSubscription({
      userId: req.user.id,
      userEmail: req.user.email,
      userName: req.user.name,
      reason
    });

    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/premium/reactivate-subscription
 * Student reactivates auto-renewal before scheduled expiry.
 */
router.post('/premium/reactivate-subscription', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const result = await subscriptionResolver.reactivateSubscription({
      userId: req.user.id
    });

    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/premium/create-order
 * Initiates an order with server-enforced amount
 */
router.post('/premium/create-order', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { planId, offerId } = req.body || {};
    if (!planId) {
      return res.status(400).json({ error: 'planId is required' });
    }

    // Look up user details
    const user = await User.findOne({ id: req.user.id });
    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }

    const order = await paymentService.createOrder({
      user: {
        id: user.id,
        name: user.name,
        email: user.email
      },
      planId,
      offerId
    });

    return res.json({
      success: true,
      ...order,
      order
    });
  } catch (err) {
    const msg = err?.message || err?.error?.description || 'Failed to create order';
    const statusCode =
      msg.includes('not configured') || msg.includes('credentials missing')
        ? 503
        : (err?.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 400);
    return res.status(statusCode).json({
      error: msg,
      ...(err?.code ? { code: err.code } : {})
    });
  }
});

/**
 * POST /api/premium/verify-payment
 * Verifies payment result idempotently and activates subscription
 */
router.post('/premium/verify-payment', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { orderId, paymentId, signature, paymentMethod } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required' });
    }

    const result = await paymentService.verifyPayment({
      user: req.user,
      orderId,
      paymentId,
      signature,
      paymentMethod
    });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        status: result.status,
        failureReason: result.failureReason || 'Payment verification failed'
      });
    }

    return res.json({
      success: true,
      status: 'success',
      alreadyProcessed: Boolean(result.alreadyProcessed),
      subscription: result.subscription,
      payment: result.payment,
      user: result.user,
      message: result.message
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/premium/webhook
 * Razorpay webhook event processor
 */
router.post('/premium/webhook', async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const headerEventId = req.headers['x-razorpay-event-id'];
    const rawBody = req.rawBody || JSON.stringify(req.body);

    const result = await paymentService.handleWebhookEvent({
      rawBody,
      signature,
      headerEventId,
      event: req.body
    });

    return res.json({ success: true, ...result });
  } catch (err) {
    console.warn('[Webhook Error]', err.message);
    return res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/premium/payment-history
 * Returns the student's payment transactions
 */
router.get('/premium/payment-history', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const payments = await Payment.find({ userId: req.user.id }).sort({ createdAt: -1 });
    return res.json({
      success: true,
      payments: payments.map((p) => p.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch payment history: ' + err.message });
  }
});

/**
 * GET /api/premium/subscription-history
 * Returns the student's subscription history
 */
router.get('/premium/subscription-history', async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const subs = await Subscription.find({ userId: req.user.id }).sort({ createdAt: -1 });
    return res.json({
      success: true,
      subscriptions: subs.map((s) => s.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch subscription history: ' + err.message });
  }
});

/**
 * GET /api/premium/verify-feature-access
 * Verifies if user has active premium access for premium-only features
 */
router.get('/premium/verify-feature-access', requirePremium, (req, res) => {
  return res.json({
    hasAccess: true,
    subscription: req.subscription,
    message: 'Premium access active'
  });
});

// -------------------------------------------------------------
// ADMIN PREMIUM APIs (All guarded by auth('admin'))
// -------------------------------------------------------------

function requireAdmin(req, res, next) {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required' });
  }
  next();
}

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * GET /api/admin/premium/overview
 * Overview metrics: subscribers, active, expired, suspended, revenue
 */
router.get('/admin/premium/overview', requireAdmin, async (req, res) => {
  try {
    const now = new Date();

    const [
      distinctSubscribers,
      activeCount,
      expiredCount,
      suspendedCount,
      revokedCount,
      successPayments,
      failedPayments,
      cancelledPayments,
      revenueAggregation,
      recentSubscriptions,
      recentPayments
    ] = await Promise.all([
      Subscription.distinct('userId'),
      Subscription.countDocuments({ status: 'active', expiryDate: { $gt: now } }),
      Subscription.countDocuments({
        $or: [{ status: 'expired' }, { status: 'active', expiryDate: { $lte: now } }]
      }),
      Subscription.countDocuments({ status: 'suspended' }),
      Subscription.countDocuments({ status: 'revoked' }),
      Payment.countDocuments({ status: 'success' }),
      Payment.countDocuments({ status: 'failed' }),
      Payment.countDocuments({ status: 'cancelled' }),
      Payment.aggregate([
        { $match: { status: 'success' } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Subscription.find().sort({ createdAt: -1 }).limit(5),
      Payment.find().sort({ createdAt: -1 }).limit(5)
    ]);

    const totalRevenuePaise = (revenueAggregation[0] && revenueAggregation[0].total) || 0;

    return res.json({
      success: true,
      overview: {
        totalSubscribers: distinctSubscribers.length,
        activeSubscriptions: activeCount,
        expiredSubscriptions: expiredCount,
        suspendedSubscriptions: suspendedCount,
        revokedSubscriptions: revokedCount,
        totalSuccessfulPayments: successPayments,
        failedPayments,
        cancelledPayments,
        totalRevenuePaise,
        totalRevenueINR: Math.round(totalRevenuePaise / 100),
        recentSubscriptions: recentSubscriptions.map((s) => s.toJSON()),
        recentPayments: recentPayments.map((p) => p.toJSON())
      }
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch premium overview: ' + err.message });
  }
});

/**
 * GET /api/admin/premium/subscriptions
 * Searchable, filterable list of subscriptions
 */
router.get('/admin/premium/subscriptions', requireAdmin, async (req, res) => {
  try {
    const { search = '', status = 'all', page = 1, limit = 50 } = req.query;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));

    const andClauses = [];
    if (status && status !== 'all') {
      if (status === 'expired') {
        andClauses.push({
          $or: [
            { status: 'expired' },
            { status: { $in: ['active', 'cancellation_scheduled'] }, expiryDate: { $lte: new Date() } }
          ]
        });
      } else if (status === 'active') {
        andClauses.push({ status: { $in: ['active', 'cancellation_scheduled'] }, expiryDate: { $gt: new Date() } });
      } else {
        andClauses.push({ status });
      }
    }

    if (search && search.trim()) {
      const term = escapeRegex(search.trim());
      const regex = new RegExp(term, 'i');
      andClauses.push({
        $or: [
          { userName: regex },
          { userEmail: regex },
          { planName: regex },
          { id: regex }
        ]
      });
    }

    const query = andClauses.length > 0 ? { $and: andClauses } : {};
    const skip = (safePage - 1) * safeLimit;
    const [total, subs] = await Promise.all([
      Subscription.countDocuments(query),
      Subscription.find(query).sort({ createdAt: -1 }).skip(skip).limit(safeLimit)
    ]);

    return res.json({
      success: true,
      total,
      page: safePage,
      limit: safeLimit,
      subscriptions: subs.map((s) => s.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch subscriptions: ' + err.message });
  }
});

/**
 * GET /api/admin/premium/payments
 * Searchable, filterable list of payments
 */
router.get('/admin/premium/payments', requireAdmin, async (req, res) => {
  try {
    const { search = '', status = 'all', page = 1, limit = 50 } = req.query;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));

    const query = {};
    if (status && status !== 'all') {
      query.status = status;
    }

    if (search && search.trim()) {
      const term = escapeRegex(search.trim());
      const regex = new RegExp(term, 'i');
      query.$or = [
        { userName: regex },
        { userEmail: regex },
        { orderId: regex },
        { paymentId: regex },
        { planName: regex }
      ];
    }

    const skip = (safePage - 1) * safeLimit;
    const [total, payments] = await Promise.all([
      Payment.countDocuments(query),
      Payment.find(query).sort({ createdAt: -1 }).skip(skip).limit(safeLimit)
    ]);

    return res.json({
      success: true,
      total,
      page: safePage,
      limit: safeLimit,
      payments: payments.map((p) => p.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch payments: ' + err.message });
  }
});

/**
 * POST /api/admin/premium/payments/:id/refund
 * Initiates a refund for a payment and revokes the associated subscription
 */
router.post('/admin/premium/payments/:id/refund', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, reason } = req.body || {};

    const result = await paymentService.refundPayment({
      paymentId: id,
      amount,
      reason,
      adminUser: req.user
    });

    return res.json({
      success: true,
      message: 'Payment refunded successfully',
      payment: result.payment,
      refund: result.refund
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/admin/premium/plans
 * All plans (active & inactive)
 */
router.get('/admin/premium/plans', requireAdmin, async (req, res) => {
  try {
    await ensureDefaultPlans();
    const plans = await PremiumPlan.find().sort({ amount: 1 });
    return res.json({
      success: true,
      plans: plans.map((p) => p.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch plans: ' + err.message });
  }
});

/**
 * POST /api/admin/premium/plans
 * Create new plan
 */
router.post('/admin/premium/plans', requireAdmin, async (req, res) => {
  try {
    const {
      name,
      description,
      amount,
      currency = 'INR',
      durationDays,
      features = [],
      tag = '',
      category = 'custom',
      isActive = true
    } = req.body || {};

    if (!name || amount === undefined || !durationDays) {
      return res.status(400).json({ error: 'name, amount (in paise), and durationDays are required' });
    }

    const planId = `plan_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
    const plan = new PremiumPlan({
      id: planId,
      name,
      description,
      amount: Number(amount),
      currency,
      durationDays: Number(durationDays),
      features: Array.isArray(features) ? features : [],
      tag,
      category: String(category || 'custom').toLowerCase(),
      isActive: Boolean(isActive)
    });

    await plan.save();

    // Audit log
    await SubscriptionAuditLog.create({
      id: `audit_${Date.now()}`,
      adminId: req.user.id,
      adminEmail: req.user.email || 'admin@abhyas.local',
      action: 'plan_create',
      reason: `Created plan "${name}" for ${amount / 100} ${currency}`,
      metadata: { planId, name, amount, durationDays }
    }).catch(() => {});

    return res.status(201).json({ success: true, plan: plan.toJSON() });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * PATCH /api/admin/premium/plans/:id
 * Update plan details
 */
const updatePlanHandler = async (req, res) => {
  try {
    const plan = await PremiumPlan.findOne({ id: req.params.id });
    if (!plan) {
      return res.status(404).json({ error: 'Plan not found' });
    }

    const allowed = ['name', 'description', 'amount', 'currency', 'durationDays', 'features', 'tag', 'category', 'isActive'];
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        if (key === 'category') plan[key] = String(req.body[key]).toLowerCase();
        else plan[key] = req.body[key];
      }
    }
    plan.updatedAt = new Date();
    await plan.save();

    await SubscriptionAuditLog.create({
      id: `audit_${Date.now()}`,
      adminId: req.user.id,
      adminEmail: req.user.email || 'admin@abhyas.local',
      action: 'plan_update',
      reason: `Updated plan "${plan.name}"`,
      metadata: { planId: plan.id, updates: req.body }
    }).catch(() => {});

    return res.json({ success: true, plan: plan.toJSON() });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
router.patch('/admin/premium/plans/:id', requireAdmin, updatePlanHandler);
router.put('/admin/premium/plans/:id', requireAdmin, updatePlanHandler);

/**
 * DELETE /api/admin/premium/plans/:id
 * Safely delete an unreferenced custom/test plan
 */
router.delete('/admin/premium/plans/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (['plan_basic', 'plan_standard', 'plan_premium'].includes(id)) {
      return res.status(400).json({ error: 'Cannot delete core production plan' });
    }
    const subCount = await Subscription.countDocuments({ planId: id });
    const payCount = await Payment.countDocuments({ planId: id });
    if (subCount > 0 || payCount > 0) {
      return res.status(400).json({
        error: `Cannot delete plan with existing subscriptions (${subCount}) or payments (${payCount})`
      });
    }
    const deleted = await PremiumPlan.findOneAndDelete({ id });
    if (!deleted) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    await SubscriptionAuditLog.create({
      id: `audit_${Date.now()}`,
      adminId: req.user.id,
      adminEmail: req.user.email || 'admin@abhyas.local',
      action: 'plan_delete',
      reason: `Deleted test/unreferenced plan "${id}"`,
      metadata: { planId: id }
    }).catch(() => {});

    return res.json({ success: true, message: `Plan ${id} deleted successfully` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * PATCH /api/admin/premium/subscriptions/:id
 * Admin action on subscription: extend, suspend, reactivate, revoke
 */
router.patch('/admin/premium/subscriptions/:id', requireAdmin, async (req, res) => {
  try {
    const { action, days, extensionDays, reason, notes } = req.body || {};
    const rawDays = extensionDays !== undefined ? extensionDays : (days !== undefined ? days : 30);
    const effectiveDays = Number(rawDays);
    const effectiveReason = String(reason || notes || '').trim();
    if (!action) {
      return res.status(400).json({ error: 'action is required (extend, suspend, reactivate, revoke)' });
    }

    const sub = await Subscription.findOne({ id: req.params.id });
    if (!sub) {
      return res.status(404).json({ error: 'Subscription not found' });
    }

    const previousStatus = sub.status;
    const previousExpiry = sub.expiryDate;
    let newExpiry = sub.expiryDate;

    if (action === 'extend') {
      if (!Number.isFinite(effectiveDays) || effectiveDays <= 0 || effectiveDays > 3650) {
        return res.status(400).json({ error: 'extensionDays must be between 1 and 3650' });
      }
      const currentExpiry = new Date(sub.expiryDate) > new Date() ? new Date(sub.expiryDate) : new Date();
      currentExpiry.setDate(currentExpiry.getDate() + effectiveDays);
      sub.expiryDate = currentExpiry;
      sub.status = 'active';
      newExpiry = sub.expiryDate;

      // Ensure user model reflects active
      await User.updateOne(
        { id: sub.userId },
        { $set: { subscriptionTier: 'premium', subscriptionPlan: sub.planName, subscriptionExpiresAt: sub.expiryDate.toISOString() } }
      ).catch(() => {});
    } else if (action === 'suspend') {
      sub.status = 'suspended';
      await Subscription.updateMany(
        { userId: sub.userId, id: { $ne: sub.id }, status: { $in: ['active', 'cancellation_scheduled'] } },
        { $set: { status: 'suspended', updatedAt: new Date() } }
      ).catch(() => {});
      await User.updateOne(
        { id: sub.userId },
        { $set: { subscriptionTier: 'free', subscriptionPlan: '', subscriptionExpiresAt: '' } }
      ).catch(() => {});
    } else if (action === 'reactivate') {
      sub.status = 'active';
      // If expiry is in past, extend by 30 days
      if (new Date(sub.expiryDate) <= new Date()) {
        const nextDate = new Date();
        nextDate.setDate(nextDate.getDate() + 30);
        sub.expiryDate = nextDate;
        newExpiry = sub.expiryDate;
      }
      await User.updateOne(
        { id: sub.userId },
        { $set: { subscriptionTier: 'premium', subscriptionPlan: sub.planName, subscriptionExpiresAt: sub.expiryDate.toISOString() } }
      ).catch(() => {});
    } else if (action === 'revoke') {
      sub.status = 'revoked';
      await Subscription.updateMany(
        { userId: sub.userId, id: { $ne: sub.id }, status: { $in: ['active', 'cancellation_scheduled'] } },
        { $set: { status: 'revoked', updatedAt: new Date() } }
      ).catch(() => {});
      await User.updateOne(
        { id: sub.userId },
        { $set: { subscriptionTier: 'free', subscriptionPlan: '', subscriptionExpiresAt: '' } }
      ).catch(() => {});
    } else {
      return res.status(400).json({ error: `Invalid action "${action}"` });
    }

    sub.updatedAt = new Date();
    await sub.save();

    // Record audit log
    await SubscriptionAuditLog.create({
      id: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      subscriptionId: sub.id,
      userId: sub.userId,
      userEmail: sub.userEmail,
      adminId: req.user.id,
      adminEmail: req.user.email || 'admin@abhyas.local',
      action,
      reason: effectiveReason || `Admin action: ${action}`,
      previousStatus,
      newStatus: sub.status,
      previousExpiry,
      newExpiry
    });

    return res.json({
      success: true,
      subscription: sub.toJSON(),
      message: `Subscription successfully updated: ${action}`
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/admin/premium/complimentary
 * Grant complimentary Premium without creating fake payment records
 */
router.post('/admin/premium/complimentary', requireAdmin, async (req, res) => {
  try {
    const { userId, studentId, planId, durationDays = 30, reason, notes } = req.body || {};
    const effectiveUserId = userId || studentId;
    const effectiveDays = Number(durationDays);
    const effectiveReason = String(reason || notes || 'Complimentary scholarship').trim();
    if (!effectiveUserId) {
      return res.status(400).json({ error: 'userId or studentId is required' });
    }
    if (!Number.isFinite(effectiveDays) || effectiveDays <= 0 || effectiveDays > 3650) {
      return res.status(400).json({ error: 'durationDays must be between 1 and 3650' });
    }
    const student = await User.findOne({ id: effectiveUserId });
    if (!student) {
      return res.status(404).json({ error: 'Student account not found' });
    }

    let planName = 'Complimentary Premium Access';
    if (planId) {
      const plan = await PremiumPlan.findOne({ id: planId });
      if (!plan) {
        return res.status(404).json({ error: `Selected plan "${planId}" was not found` });
      }
      planName = plan.name;
    }

    const activeSub = await Subscription.findOne({
      userId: student.id,
      status: { $in: ['active', 'cancellation_scheduled'] },
      expiryDate: { $gt: new Date() }
    }).sort({ expiryDate: -1 });

    const startDate = activeSub ? new Date(activeSub.startDate) : new Date();
    const expiryDate = activeSub ? new Date(activeSub.expiryDate) : new Date();
    expiryDate.setDate(expiryDate.getDate() + effectiveDays);

    const subId = `sub_comp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const subscription = new Subscription({
      id: subId,
      userId: student.id,
      userEmail: student.email,
      userName: student.name,
      planId: planId || 'plan_complimentary',
      planName,
      status: 'active',
      startDate,
      expiryDate,
      grantedBy: 'complimentary',
      notes: effectiveReason
    });

    await subscription.save();

    if (activeSub) {
      await Subscription.updateMany(
        { userId: student.id, id: { $ne: subId }, status: { $in: ['active', 'cancellation_scheduled'] } },
        { $set: { status: 'expired', notes: `Superseded by complimentary ${subId}`, updatedAt: new Date() } }
      ).catch(() => {});
    }

    // Update student user record
    student.subscriptionTier = 'premium';
    student.subscriptionPlan = planName;
    student.subscriptionExpiresAt = expiryDate.toISOString();
    await student.save();

    // Audit log
    await SubscriptionAuditLog.create({
      id: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      subscriptionId: subId,
      userId: student.id,
      userEmail: student.email,
      adminId: req.user.id,
      adminEmail: req.user.email || 'admin@abhyas.local',
      action: 'grant_complimentary',
      reason: effectiveReason,
      newStatus: 'active',
      newExpiry: expiryDate,
      metadata: { durationDays: effectiveDays, planName }
    });

    return res.status(201).json({
      success: true,
      subscription: subscription.toJSON(),
      user: student.toPublicJSON(),
      message: `Granted ${effectiveDays} days of complimentary access to ${student.name}`
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/admin/premium/audit-logs
 * List audit logs
 */
router.get('/admin/premium/audit-logs', requireAdmin, async (req, res) => {
  try {
    const { limit = 50 } = req.query;
    const logs = await SubscriptionAuditLog.find().sort({ createdAt: -1 }).limit(Number(limit));
    return res.json({
      success: true,
      logs: logs.map((l) => l.toJSON())
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch audit logs: ' + err.message });
  }
});

module.exports = router;
