const subscriptionResolver = require('../services/subscriptionResolver');

/**
 * Middleware: Enforces that the authenticated user possesses an active Premium subscription.
 * Dynamically validates against MongoDB and automatically checks expiry.
 * Never trusts client-side storage or flags.
 */
async function requirePremium(req, res, next) {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Admins bypass premium restriction for management/inspection
    if (req.user.role === 'admin') {
      return next();
    }

    // Authoritative resolution via SubscriptionResolver
    const resolution = await subscriptionResolver.resolveUserSubscription(req.user.id);

    if (!resolution.hasAccess) {
      return res.status(403).json({
        error: 'Active Premium subscription required to access this feature',
        code: 'PREMIUM_REQUIRED',
        status: resolution.status,
        message: resolution.message || 'No active Premium subscription'
      });
    }

    req.subscription = resolution;
    next();
  } catch (err) {
    console.error('[requirePremium error]:', err.message);
    return res.status(500).json({ error: 'Failed to verify subscription status' });
  }
}

module.exports = { requirePremium };
