const { DeepZenUsage } = require('../models');
const {
  getIstDateKey,
  getNextIstMidnightIso,
  resolveMitraEntitlement
} = require('./mitraAccessService');

const FREE_DEEP_ZEN_DAILY_LIMIT = 1;
const PREMIUM_DEEP_ZEN_DAILY_LIMIT = 2;

const FREE_LIMIT_REACHED_MESSAGE =
  'Your free Deep Zen session for today has been used.';
const PREMIUM_LIMIT_REACHED_MESSAGE =
  'Your daily Deep Zen limit is completed. You can use Deep Zen again tomorrow.';

function getDailyLimit(isPremium) {
  return isPremium ? PREMIUM_DEEP_ZEN_DAILY_LIMIT : FREE_DEEP_ZEN_DAILY_LIMIT;
}

/**
 * Authoritative Deep Zen entitlement + IST daily usage status
 * - Free (and expired Premium): 1 use/day
 * - Premium (and Admin): 2 uses/day
 */
async function getDeepZenStatus(user, now = Date.now()) {
  const date = getIstDateKey(now);
  const resetAt = getNextIstMidnightIso(now);
  const entitlement = await resolveMitraEntitlement(user);
  const isPremium = Boolean(entitlement.isPremium);
  const dailyLimit = getDailyLimit(isPremium);

  const doc = user?.id
    ? await DeepZenUsage.findOne({ userId: user.id, date }).lean().catch(() => null)
    : null;
  const usedCount = Number(doc?.usedCount || 0);
  const remainingCount = Math.max(0, dailyLimit - usedCount);
  const limitReached = remainingCount <= 0;

  return {
    ok: true,
    isPremium,
    tier: isPremium ? 'premium' : 'free',
    allowed: !limitReached,
    date,
    timezone: 'IST',
    resetAt,
    dailyLimit,
    usedCount,
    remainingCount,
    limitReached,
    upgradeRequired: !isPremium && limitReached,
    subscriptionStatus: entitlement.subscriptionStatus,
    expiryDate: entitlement.expiryDate,
    message: limitReached
      ? (isPremium ? PREMIUM_LIMIT_REACHED_MESSAGE : FREE_LIMIT_REACHED_MESSAGE)
      : ''
  };
}

/**
 * Atomically checks entitlement and consumes 1 Deep Zen use for today (IST).
 * - Free (and expired Premium): max 1/day
 * - Premium (and Admin): max 2/day
 * Prevents concurrent requests and repeated clicks from exceeding the daily limit.
 */
async function startDeepZenSession({ user, sessionClientId = '', now = Date.now() }) {
  const date = getIstDateKey(now);
  const resetAt = getNextIstMidnightIso(now);
  const entitlement = await resolveMitraEntitlement(user);
  const isPremium = Boolean(entitlement.isPremium);
  const dailyLimit = getDailyLimit(isPremium);
  const cleanSessionId =
    typeof sessionClientId === 'string' ? sessionClientId.trim().slice(0, 120) : '';

  // Ensure document exists without conflicting with Mongoose timestamps updatedAt
  try {
    await DeepZenUsage.updateOne(
      { userId: user.id, date },
      {
        $setOnInsert: {
          userId: user.id,
          date,
          usedCount: 0,
          sessionIds: []
        }
      },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  // Idempotency: if this exact sessionClientId was already counted today, do NOT double-count
  if (cleanSessionId) {
    const existing = await DeepZenUsage.findOne({
      userId: user.id,
      date,
      sessionIds: cleanSessionId
    }).lean();

    if (existing) {
      const usedCount = Number(existing.usedCount || 0);
      const remainingCount = Math.max(0, dailyLimit - usedCount);
      return {
        ok: true,
        allowed: true,
        alreadyRecorded: true,
        statusCode: 200,
        status: {
          ok: true,
          isPremium,
          tier: isPremium ? 'premium' : 'free',
          allowed: remainingCount > 0,
          date,
          timezone: 'IST',
          resetAt,
          dailyLimit,
          usedCount,
          remainingCount,
          limitReached: remainingCount <= 0,
          upgradeRequired: !isPremium && remainingCount <= 0,
          subscriptionStatus: entitlement.subscriptionStatus,
          expiryDate: entitlement.expiryDate
        }
      };
    }
  }

  // Atomic check-and-increment against the user's tier limit
  const updateOps = { $inc: { usedCount: 1 } };
  if (cleanSessionId) {
    updateOps.$addToSet = { sessionIds: cleanSessionId };
  }

  const updated = await DeepZenUsage.findOneAndUpdate(
    {
      userId: user.id,
      date,
      usedCount: { $lt: dailyLimit }
    },
    updateOps,
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const currentStatus = await getDeepZenStatus(user, now);
    const message = isPremium ? PREMIUM_LIMIT_REACHED_MESSAGE : FREE_LIMIT_REACHED_MESSAGE;
    return {
      ok: false,
      allowed: false,
      statusCode: 429,
      code: isPremium ? 'DEEP_ZEN_LIMIT_REACHED' : 'DEEP_ZEN_FREE_LIMIT_REACHED',
      error: message,
      message,
      upgradeRequired: !isPremium,
      resetAt,
      status: currentStatus
    };
  }

  const usedCount = Number(updated.usedCount || 0);
  const remainingCount = Math.max(0, dailyLimit - usedCount);

  return {
    ok: true,
    allowed: true,
    alreadyRecorded: false,
    statusCode: 200,
    status: {
      ok: true,
      isPremium,
      tier: isPremium ? 'premium' : 'free',
      allowed: remainingCount > 0,
      date,
      timezone: 'IST',
      resetAt,
      dailyLimit,
      usedCount,
      remainingCount,
      limitReached: remainingCount <= 0,
      upgradeRequired: !isPremium && remainingCount <= 0,
      subscriptionStatus: entitlement.subscriptionStatus,
      expiryDate: entitlement.expiryDate,
      message: remainingCount <= 0
        ? (isPremium ? PREMIUM_LIMIT_REACHED_MESSAGE : FREE_LIMIT_REACHED_MESSAGE)
        : ''
    }
  };
}

module.exports = {
  FREE_DEEP_ZEN_DAILY_LIMIT,
  PREMIUM_DEEP_ZEN_DAILY_LIMIT,
  DEEP_ZEN_DAILY_LIMIT: PREMIUM_DEEP_ZEN_DAILY_LIMIT,
  FREE_LIMIT_REACHED_MESSAGE,
  PREMIUM_LIMIT_REACHED_MESSAGE,
  getDeepZenStatus,
  startDeepZenSession
};
