const { MitraUsage } = require('../models');
const subscriptionResolver = require('./subscriptionResolver');

const FREE_DAILY_MESSAGE_LIMIT = 10;
const FREE_DAILY_WORD_LIMIT = 500;
const PREMIUM_RATE_LIMIT_PER_MIN = 30;
const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30

// In-memory per-user minute buckets for Premium provider safeguard
const premiumRateBuckets = new Map();

/**
 * Current IST date string in YYYY-MM-DD format
 */
function getIstDateKey(input = Date.now()) {
  const ms = input instanceof Date ? input.getTime() : Number(input);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * ISO timestamp for the next 00:00:00 IST (daily quota reset instant)
 */
function getNextIstMidnightIso(input = Date.now()) {
  const ms = input instanceof Date ? input.getTime() : Number(input);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const istDateStr = getIstDateKey(safeMs);
  const [y, m, d] = istDateStr.split('-').map(Number);
  // 00:00:00 IST next day in UTC milliseconds
  const nextMidnightUtcMs = Date.UTC(y, m - 1, d + 1, 0, 0, 0) - IST_OFFSET_MS;
  return new Date(nextMidnightUtcMs).toISOString();
}

/**
 * Multilingual-safe word counter (English, Marathi, Hindi, numbers)
 */
function countWords(text) {
  if (!text || typeof text !== 'string') return 0;
  const cleaned = text
    .replace(/[*_`~#>\[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(' ').filter(Boolean).length;
}

/**
 * Truncates text cleanly to at most maxWords words without breaking tokens
 */
function truncateToWordLimit(text, maxWords) {
  const limit = Math.max(0, Math.floor(Number(maxWords) || 0));
  if (limit <= 0) return '';
  if (!text || typeof text !== 'string') return '';

  const total = countWords(text);
  if (total <= limit) return text;

  const tokens = text.split(/(\s+)/);
  let wordsKept = 0;
  let result = '';

  for (const tok of tokens) {
    if (!tok) continue;
    if (/^\s+$/.test(tok)) {
      if (wordsKept > 0 && wordsKept < limit) result += tok;
      continue;
    }
    const stripped = tok.replace(/[*_`~#>\[\]()]+/g, '').trim();
    if (!stripped) {
      if (wordsKept < limit) result += tok;
      continue;
    }
    if (wordsKept >= limit) break;
    result += tok;
    wordsKept += 1;
  }

  return `${result.trim()}…`;
}

/**
 * Detects requests that ask for personalized study guidance or analysis of personal study data
 */
const PERSONALIZED_GUIDANCE_PATTERNS = [
  // Direct study data / progress / sessions / hours
  /\bmy\s+(study\s+)?(progress|hours|sessions|stats|statistics|performance|history|consistency|streak|weak\s+subjects?|weak\s+areas?|pending\s+topics?|completed\s+topics?|topic\s+progress|report|data|analytics)\b/i,
  /\bhow\s+much\s+(did\s+i|have\s+i)\s+stud(y|ied)\b/i,
  /\banaly[sz]e\s+my\b/i,
  /\breview\s+my\s+(study|progress|sessions|hours|performance|topics?|subjects?)\b/i,
  /\bbased\s+on\s+my\s+(study|data|hours|sessions|progress|history|topics?|performance)\b/i,
  /\bpersonaliz(ed|e)\s+(ai\s+)?(study\s+)?(guidance|plan|schedule|recommendations?|advice|analysis)\b/i,
  /\bpersonal\s+(study\s+)?(guidance|analysis|plan|recommendations?|report)\b/i,
  /\bweak\s+subjects?\b/i,
  /\btoday'?s\s+hours\b/i,
  /\bstudy\s+consistency\b/i,
  /\btopic\s+progress\b/i,
  /\bpending\s+topics?\b/i,
  /\bcompleted\s+topics?\b/i,
  /\bprogress\s+report\b/i,
  /\bmy\s+study\s+(plan|timetable|schedule|routine|time)\b/i,
  /\brecommend(ations?)?\s+(for\s+me|based\s+on\s+my)\b/i,
  // Marathi
  /माझा\s*अभ्यास/,
  /माझी\s*प्रगती/,
  /आज\s*किती\s*अभ्यास/,
  /अभ्यासाचे\s*तास/,
  /वैयक्तिक\s*(अभ्यास\s*)?मार्गदर्शन/,
  /वैयक्तिक\s*अभ्यास\s*नियोजन/,
  /कमकुवत\s*विषय/,
  /प्रलंबित\s*टॉपिक/,
  /अभ्यास\s*विश्लेषण/,
  /माझ्या\s*डेटावर\s*आधारित/,
  // Hindi
  /मेरी\s*प्रगति/,
  /मेरी\s*पढ़ाई/,
  /आज\s*कितनी\s*पढ़ाई/,
  /मेरा\s*स्टडी\s*रिपोर्ट/,
  /व्यक्तिगत\s*(अध्ययन\s*)?मार्गदर्शन/,
  /कमजोर\s*विषय/,
  /मेरे\s*डेटा\s*के\s*आधार\s*पर/,
  /मेरी\s*स्टडी\s*हिस्ट्री/
];

function isPersonalizedGuidanceRequest(message) {
  const clean = String(message || '').trim();
  if (!clean) return false;
  return PERSONALIZED_GUIDANCE_PATTERNS.some((rx) => rx.test(clean));
}

/**
 * Authoritative subscription entitlement resolution (never trusts frontend flags)
 */
async function resolveMitraEntitlement(user) {
  if (!user || !user.id) {
    return {
      isAuthenticated: false,
      isPremium: false,
      tier: 'free',
      subscriptionStatus: 'none',
      expiryDate: null,
      personalizedGuidanceAllowed: false
    };
  }

  // Preserve admin access and role permissions
  if (user.role === 'admin') {
    return {
      isAuthenticated: true,
      isPremium: true,
      tier: 'premium',
      subscriptionStatus: 'admin',
      expiryDate: null,
      personalizedGuidanceAllowed: true
    };
  }

  const sub = await subscriptionResolver.resolveUserSubscription(user.id);
  const isPremium = Boolean(sub && sub.isActive && sub.hasAccess && sub.tier === 'premium');

  return {
    isAuthenticated: true,
    isPremium,
    tier: isPremium ? 'premium' : 'free',
    subscriptionStatus: sub?.status || 'none',
    expiryDate: sub?.expiryDate || null,
    planName: sub?.planName || '',
    personalizedGuidanceAllowed: isPremium
  };
}

/**
 * Checks per-minute rate limit safeguard for Premium users
 */
function checkPremiumRateLimit(userId, now = Date.now()) {
  const windowStart = now - 60 * 1000;
  const list = (premiumRateBuckets.get(userId) || []).filter((ts) => ts > windowStart);
  if (list.length >= PREMIUM_RATE_LIMIT_PER_MIN) {
    premiumRateBuckets.set(userId, list);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((list[0] + 60 * 1000 - now) / 1000)) };
  }
  list.push(now);
  premiumRateBuckets.set(userId, list);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Reads current IST daily usage snapshot for a user
 */
async function getUsageSnapshot({ userId, isPremium, now = Date.now() }) {
  const date = getIstDateKey(now);
  const resetAt = getNextIstMidnightIso(now);

  if (isPremium) {
    return {
      tier: 'premium',
      date,
      timezone: 'IST',
      resetAt,
      messageCount: 0,
      wordsGenerated: 0,
      messageLimit: null,
      wordLimit: null,
      messagesRemaining: null,
      wordsRemaining: null,
      limitReached: false,
      limitType: null,
      personalizedGuidanceAllowed: true
    };
  }

  let doc = null;
  if (userId) {
    doc = await MitraUsage.findOne({ userId, date }).lean().catch(() => null);
  }

  const messageCount = Number(doc?.messageCount || 0);
  const wordsGenerated = Number(doc?.wordsGenerated || 0);
  const messagesRemaining = Math.max(0, FREE_DAILY_MESSAGE_LIMIT - messageCount);
  const wordsRemaining = Math.max(0, FREE_DAILY_WORD_LIMIT - wordsGenerated);

  let limitType = null;
  if (messagesRemaining <= 0) limitType = 'messages';
  else if (wordsRemaining <= 0) limitType = 'words';

  return {
    tier: 'free',
    date,
    timezone: 'IST',
    resetAt,
    messageCount,
    wordsGenerated,
    messageLimit: FREE_DAILY_MESSAGE_LIMIT,
    wordLimit: FREE_DAILY_WORD_LIMIT,
    messagesRemaining,
    wordsRemaining,
    limitReached: Boolean(limitType),
    limitType,
    personalizedGuidanceAllowed: false
  };
}

/**
 * Atomically reserves 1 Free message slot in MongoDB for the current IST day.
 * Safe under concurrent requests (prevents bypassing the 10-msg / 500-word limits).
 */
async function reserveFreeMessageSlot(userId, now = Date.now()) {
  const date = getIstDateKey(now);
  const resetAt = getNextIstMidnightIso(now);

  // Ensure document exists atomically without failing on concurrent inserts
  try {
    await MitraUsage.updateOne(
      { userId, date },
      {
        $setOnInsert: {
          userId,
          date,
          messageCount: 0,
          wordsGenerated: 0
        }
      },
      { upsert: true }
    );
  } catch (err) {
    // Duplicate key race (E11000) is harmless; document now exists
    if (err?.code !== 11000) throw err;
  }

  // Atomic check-and-increment
  const updated = await MitraUsage.findOneAndUpdate(
    {
      userId,
      date,
      messageCount: { $lt: FREE_DAILY_MESSAGE_LIMIT },
      wordsGenerated: { $lt: FREE_DAILY_WORD_LIMIT }
    },
    {
      $inc: { messageCount: 1 },
      $set: { updatedAt: new Date(now) }
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const snap = await getUsageSnapshot({ userId, isPremium: false, now });
    return { allowed: false, usage: snap, date, resetAt };
  }

  return {
    allowed: true,
    date,
    resetAt,
    wordsRemainingBeforeReply: Math.max(0, FREE_DAILY_WORD_LIMIT - Number(updated.wordsGenerated || 0)),
    messageCountAfterReserve: Number(updated.messageCount || 0),
    wordsGeneratedBeforeReply: Number(updated.wordsGenerated || 0)
  };
}

/**
 * Releases a previously reserved message slot if generation failed before returning a reply
 */
async function releaseFreeMessageSlot(userId, date) {
  if (!userId || !date) return;
  await MitraUsage.updateOne(
    { userId, date, messageCount: { $gt: 0 } },
    { $inc: { messageCount: -1 }, $set: { updatedAt: new Date() } }
  ).catch(() => {});
}

/**
 * Records generated AI response words atomically for a Free user
 */
async function recordGeneratedWords(userId, date, wordsAdded) {
  const safeWords = Math.max(0, Math.floor(Number(wordsAdded) || 0));
  if (!userId || !date) return null;

  const updated = await MitraUsage.findOneAndUpdate(
    { userId, date },
    {
      $inc: { wordsGenerated: safeWords },
      $set: { updatedAt: new Date() }
    },
    { returnDocument: 'after' }
  ).lean();

  const messageCount = Number(updated?.messageCount || 0);
  const wordsGenerated = Number(updated?.wordsGenerated || 0);
  const messagesRemaining = Math.max(0, FREE_DAILY_MESSAGE_LIMIT - messageCount);
  const wordsRemaining = Math.max(0, FREE_DAILY_WORD_LIMIT - wordsGenerated);

  let limitType = null;
  if (messagesRemaining <= 0) limitType = 'messages';
  else if (wordsRemaining <= 0) limitType = 'words';

  return {
    tier: 'free',
    date,
    timezone: 'IST',
    resetAt: getNextIstMidnightIso(),
    messageCount,
    wordsGenerated,
    messageLimit: FREE_DAILY_MESSAGE_LIMIT,
    wordLimit: FREE_DAILY_WORD_LIMIT,
    messagesRemaining,
    wordsRemaining,
    limitReached: Boolean(limitType),
    limitType,
    personalizedGuidanceAllowed: false
  };
}

function getSessionDurationSeconds(session) {
  if (!session) return 0;
  if (typeof session.durationSeconds === 'number' && session.durationSeconds > 0) {
    return session.durationSeconds;
  }
  if (typeof session.duration === 'number' && session.duration > 0) {
    return session.duration;
  }
  if (typeof session.minutes === 'number' && session.minutes > 0) {
    return session.minutes * 60;
  }
  if (session.startTime && session.endTime) {
    const diff = (new Date(session.endTime).getTime() - new Date(session.startTime).getTime()) / 1000;
    return diff > 0 ? diff : 0;
  }
  return 0;
}

function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

/**
 * Computes strictly verified study metrics from the authenticated user's DB records
 */
function buildPersonalizedStudyContext({
  sessions = [],
  plans = [],
  topicProgress = [],
  subjects = [],
  now = Date.now()
}) {
  const todayIst = getIstDateKey(now);
  const sevenDaysAgoMs = now - 7 * 24 * 60 * 60 * 1000;
  const fourteenDaysAgoMs = now - 14 * 24 * 60 * 60 * 1000;

  const subjectNameById = new Map();
  for (const subj of subjects || []) {
    const sid = subj.id || subj._id?.toString?.();
    if (sid) subjectNameById.set(String(sid), subj.name || subj.title || String(sid));
  }

  let totalSeconds = 0;
  let todaySeconds = 0;
  let todaySessionsCount = 0;
  let weekSeconds = 0;
  let weekSessionsCount = 0;
  const activeDaysLast7 = new Set();
  const activeDaysLast14 = new Set();
  const subjectSeconds = new Map();

  for (const s of sessions || []) {
    const dur = getSessionDurationSeconds(s);
    const tsRaw = s.endTime || s.completedAt || s.startTime || s.createdAt || s.date;
    const tsMs = tsRaw ? new Date(tsRaw).getTime() : NaN;
    const sDateIst = Number.isFinite(tsMs)
      ? getIstDateKey(tsMs)
      : (typeof s.date === 'string' ? s.date.slice(0, 10) : '');

    totalSeconds += dur;

    if (sDateIst === todayIst) {
      todaySeconds += dur;
      todaySessionsCount += 1;
    }

    if (Number.isFinite(tsMs) && tsMs >= sevenDaysAgoMs) {
      weekSeconds += dur;
      weekSessionsCount += 1;
      if (sDateIst) activeDaysLast7.add(sDateIst);
    }

    if (Number.isFinite(tsMs) && tsMs >= fourteenDaysAgoMs && sDateIst) {
      activeDaysLast14.add(sDateIst);
    }

    const subjKey =
      s.subjectName ||
      subjectNameById.get(String(s.subjectId || '')) ||
      (s.subject && typeof s.subject === 'string' ? s.subject : '') ||
      'General Study';
    subjectSeconds.set(subjKey, (subjectSeconds.get(subjKey) || 0) + dur);
  }

  const subjectBreakdown = Array.from(subjectSeconds.entries())
    .map(([name, seconds]) => ({
      name,
      seconds,
      hours: Number((seconds / 3600).toFixed(2)),
      formatted: formatDuration(seconds),
      sharePercent: totalSeconds > 0 ? Math.round((seconds / totalSeconds) * 100) : 0
    }))
    .sort((a, b) => b.seconds - a.seconds);

  // Also include subjects with 0 study time to identify weak/neglected areas
  const studiedNamesLower = new Set(subjectBreakdown.map((x) => x.name.toLowerCase()));
  const unstudiedSubjects = [];
  for (const subj of subjects || []) {
    const label = subj.name || subj.title;
    if (label && !studiedNamesLower.has(label.toLowerCase())) {
      unstudiedSubjects.push(label);
    }
  }

  // Plans summary
  const completedPlans = (plans || []).filter((p) => Boolean(p.done || p.completed));
  const pendingPlans = (plans || []).filter((p) => !p.done && !p.completed);

  // Topic progress summary
  const completedTopics = (topicProgress || []).filter(
    (tp) => tp.completed === true || tp.status === 'completed' || Number(tp.progress) >= 100
  );
  const pendingTopics = (topicProgress || []).filter(
    (tp) => tp.completed !== true && tp.status !== 'completed' && Number(tp.progress || 0) < 100
  );
  const totalTrackedTopics = completedTopics.length + pendingTopics.length;
  const topicCompletionPercent =
    totalTrackedTopics > 0 ? Math.round((completedTopics.length / totalTrackedTopics) * 100) : 0;

  // Weak subjects: least studied subjects first (including unstudied)
  const weakSubjects = [
    ...unstudiedSubjects.map((name) => ({ name, formatted: '0m', hours: 0 })),
    ...subjectBreakdown.slice().reverse().slice(0, 2).map((s) => ({
      name: s.name,
      formatted: s.formatted,
      hours: s.hours
    }))
  ].slice(0, 3);

  const avgDailyWeekHours = Number(((weekSeconds / 3600) / 7).toFixed(2));
  const consistencyPercent7 = Math.round((activeDaysLast7.size / 7) * 100);

  return {
    dateIst: todayIst,
    totalSessions: (sessions || []).length,
    totalSeconds,
    totalHours: Number((totalSeconds / 3600).toFixed(2)),
    totalFormatted: formatDuration(totalSeconds),
    todaySessionsCount,
    todaySeconds,
    todayFormatted: formatDuration(todaySeconds),
    weekSessionsCount,
    weekSeconds,
    weekFormatted: formatDuration(weekSeconds),
    avgDailyWeekHours,
    activeDaysLast7: activeDaysLast7.size,
    activeDaysLast14: activeDaysLast14.size,
    consistencyPercent7,
    subjectBreakdown,
    weakSubjects,
    completedPlansCount: completedPlans.length,
    pendingPlansCount: pendingPlans.length,
    pendingPlanTitles: pendingPlans.slice(0, 3).map((p) => p.title || p.topic || p.subject).filter(Boolean),
    completedTopicsCount: completedTopics.length,
    pendingTopicsCount: pendingTopics.length,
    pendingTopicTitles: pendingTopics.slice(0, 3).map((tp) => tp.topicTitle || tp.topic || tp.title || tp.topicId).filter(Boolean),
    topicCompletionPercent
  };
}

/**
 * Builds structured, data-grounded personalized study guidance in EN / MR / HI
 * strictly using the authenticated user's real DB stats.
 */
function generatePersonalizedGuidanceReply({ lang = 'en', userName = 'Aspirant', studyData }) {
  const s = studyData;
  const topSubjectsText = s.subjectBreakdown.length > 0
    ? s.subjectBreakdown.slice(0, 3).map((x) => `${x.name} (${x.formatted}, ${x.sharePercent}%)`).join(', ')
    : null;
  const weakSubjectsText = s.weakSubjects.length > 0
    ? s.weakSubjects.map((x) => `${x.name} (${x.formatted})`).join(', ')
    : null;
  const pendingTopicsText = s.pendingTopicTitles.length > 0
    ? s.pendingTopicTitles.join(', ')
    : null;

  if (lang === 'mr') {
    const lines = [
      `⭐ **${userName} यांचे वैयक्तिक AI अभ्यास विश्लेषण (Premium)**`,
      ``,
      `📊 **प्रत्यक्ष अभ्यास आकडेवारी:**`,
      `• **एकूण अभ्यास:** ${s.totalFormatted} (${s.totalSessions} सत्रे)`,
      `• **आजचा अभ्यास:** ${s.todayFormatted} (${s.todaySessionsCount} सत्रे)`,
      `• **मागील ७ दिवस:** ${s.weekFormatted} (${s.weekSessionsCount} सत्रे, सरासरी ${s.avgDailyWeekHours} तास/दिवस)`,
      `• **सातत्य (Consistency):** मागील ७ दिवसांपैकी **${s.activeDaysLast7}/7 दिवस** सक्रिय (${s.consistencyPercent7}%)`,
      `• **टॉपिक प्रगती:** ${s.completedTopicsCount} पूर्ण | ${s.pendingTopicsCount} प्रलंबित (${s.topicCompletionPercent}%)`,
      `• **नियोजन कार्ये:** ${s.completedPlansCount} पूर्ण | ${s.pendingPlansCount} बाकी`,
      ``
    ];

    if (topSubjectsText) {
      lines.push(`🏆 **सर्वाधिक अभ्यासलेले विषय:** ${topSubjectsText}`);
    }
    if (weakSubjectsText) {
      lines.push(`⚠️ **लक्ष देण्याची गरज असलेले विषय:** ${weakSubjectsText}`);
    }
    if (pendingTopicsText) {
      lines.push(`📌 **प्रलंबित टॉपिक्स (प्राधान्य):** ${pendingTopicsText}`);
    }

    lines.push(``);
    lines.push(`🎯 **तुमच्यासाठी वैयक्तिक शिफारशी:**`);
    if (s.totalSessions === 0) {
      lines.push(`• अद्याप कोणतीही अभ्यास सत्रे नोंदवलेली नाहीत. आज २५ मिनिटांचे पहिले पोमोडोरो सत्र सुरू करा.`);
    } else if (s.todaySeconds === 0) {
      lines.push(`• आज अद्याप अभ्यास सुरू झालेला नाही. लय कायम ठेवण्यासाठी किमान ४५ मिनिटांचे सत्र आता सुरू करा.`);
    } else {
      lines.push(`• आज तुम्ही ${s.todayFormatted} अभ्यास केला आहे — उत्तम सातत्य! पुढील सत्रात कमजोर विषयाला प्राधान्य द्या.`);
    }
    if (s.weakSubjects.length > 0) {
      lines.push(`• **कमजोर विषयासाठी योजना:** पुढील ७ दिवसांत रोज किमान १ तास **${s.weakSubjects[0].name}** ला द्या.`);
    }
    if (s.consistencyPercent7 < 70) {
      lines.push(`• **सातत्य सुधारणा:** रोज किमान १ ठराविक वेळेत अभ्यास सत्र नोंदवून ७ पैकी ५+ दिवस सक्रिय राहण्याचे उद्दिष्ट ठेवा.`);
    } else {
      lines.push(`• **उजळणी शिफारस:** तुमचे सातत्य उत्तम आहे (${s.consistencyPercent7}%). आठवड्याच्या शेवटी PYQ व अॅक्टिव्ह रिकॉल सत्र घ्या.`);
    }

    return {
      text: lines.join('\n'),
      action: 'view_progress',
      suggestedActionLabel: '📊 संपूर्ण विश्लेषण पहा'
    };
  }

  if (lang === 'hi') {
    const lines = [
      `⭐ **${userName} का व्यक्तिगत AI अध्ययन विश्लेषण (Premium)**`,
      ``,
      `📊 **आपके वास्तविक अध्ययन आँकड़े:**`,
      `• **कुल अध्ययन:** ${s.totalFormatted} (${s.totalSessions} सेशन)`,
      `• **आज का अध्ययन:** ${s.todayFormatted} (${s.todaySessionsCount} सेशन)`,
      `• **पिछले 7 दिन:** ${s.weekFormatted} (${s.weekSessionsCount} सेशन, औसत ${s.avgDailyWeekHours} घंटे/दिन)`,
      `• **निरंतरता (Consistency):** पिछले 7 दिनों में **${s.activeDaysLast7}/7 दिन** सक्रिय (${s.consistencyPercent7}%)`,
      `• **टॉपिक प्रगति:** ${s.completedTopicsCount} पूर्ण | ${s.pendingTopicsCount} लंबित (${s.topicCompletionPercent}%)`,
      `• **प्लानर कार्य:** ${s.completedPlansCount} पूर्ण | ${s.pendingPlansCount} बाकी`,
      ``
    ];

    if (topSubjectsText) {
      lines.push(`🏆 **सबसे अधिक पढ़े गए विषय:** ${topSubjectsText}`);
    }
    if (weakSubjectsText) {
      lines.push(`⚠️ **ध्यान देने योग्य कमजोर विषय:** ${weakSubjectsText}`);
    }
    if (pendingTopicsText) {
      lines.push(`📌 **लंबित टॉपिक्स (प्राथमिकता):** ${pendingTopicsText}`);
    }

    lines.push(``);
    lines.push(`🎯 **व्यक्तिगत अध्ययन सुझाव:**`);
    if (s.totalSessions === 0) {
      lines.push(`• अभी तक कोई अध्ययन सेशन रिकॉर्ड नहीं हुआ है। आज 25 मिनट का पहला पोमोडोरो सेशन शुरू करें।`);
    } else if (s.todaySeconds === 0) {
      lines.push(`• आज अभी तक कोई सेशन दर्ज नहीं हुआ है। अपनी लय बनाए रखने के लिए 45 मिनट का सत्र शुरू करें।`);
    } else {
      lines.push(`• आज आपने ${s.todayFormatted} पढ़ाई की है। अगले स्लॉट में कमजोर विषय को समय दें।`);
    }
    if (s.weakSubjects.length > 0) {
      lines.push(`• **कमजोर विषय रणनीति:** इस सप्ताह प्रतिदिन कम से कम 1 घंटा **${s.weakSubjects[0].name}** को दें।`);
    }
    if (s.consistencyPercent7 < 70) {
      lines.push(`• **निरंतरता सुधार:** प्रतिदिन एक निश्चित समय पर पढ़कर 7 में से कम से कम 5 दिन सक्रिय रहने का लक्ष्य रखें।`);
    } else {
      lines.push(`• **रिवीजन सुझाव:** आपकी निरंतरता शानदार है (${s.consistencyPercent7}%)। सप्ताहांत में PYQ व सक्रिय रिकॉल करें।`);
    }

    return {
      text: lines.join('\n'),
      action: 'view_progress',
      suggestedActionLabel: '📊 पूरा एनालिटिक्स देखें'
    };
  }

  // Default English
  const lines = [
    `⭐ **Personalized AI Study Guidance for ${userName} (Premium)**`,
    ``,
    `📊 **Your Verified Study Snapshot:**`,
    `• **Total Study Time:** ${s.totalFormatted} (${s.totalSessions} sessions)`,
    `• **Today:** ${s.todayFormatted} (${s.todaySessionsCount} sessions)`,
    `• **Last 7 Days:** ${s.weekFormatted} (${s.weekSessionsCount} sessions, avg ${s.avgDailyWeekHours} hrs/day)`,
    `• **Study Consistency:** Active **${s.activeDaysLast7}/7 days** this week (${s.consistencyPercent7}%) • **${s.activeDaysLast14}/14 days** in 2 weeks`,
    `• **Topic Progress:** ${s.completedTopicsCount} completed | ${s.pendingTopicsCount} pending (${s.topicCompletionPercent}%)`,
    `• **Planner Tasks:** ${s.completedPlansCount} done | ${s.pendingPlansCount} pending`,
    ``
  ];

  if (topSubjectsText) {
    lines.push(`🏆 **Top Studied Subjects:** ${topSubjectsText}`);
  }
  if (weakSubjectsText) {
    lines.push(`⚠️ **Weak / Under-studied Areas:** ${weakSubjectsText}`);
  }
  if (pendingTopicsText) {
    lines.push(`📌 **Priority Pending Topics:** ${pendingTopicsText}`);
  }

  lines.push(``);
  lines.push(`🎯 **Actionable Recommendations:**`);
  if (s.totalSessions === 0) {
    lines.push(`• You haven't logged any study sessions yet. Start with a focused 25-minute Pomodoro session today to build your baseline.`);
  } else if (s.todaySeconds === 0) {
    lines.push(`• No session logged yet today. Start a quick 45-minute block now to maintain your weekly consistency.`);
  } else {
    lines.push(`• Great work logging ${s.todayFormatted} today! Schedule your next block on a weaker subject for balanced coverage.`);
  }
  if (s.weakSubjects.length > 0) {
    lines.push(`• **Subject Balance:** Allocate at least 60 minutes daily over the next 7 days to **${s.weakSubjects[0].name}**.`);
  }
  if (s.pendingPlansCount > 0) {
    lines.push(`• **Backlog Clearance:** Complete 2 pending planner tasks first tomorrow morning before starting new chapters.`);
  }
  if (s.consistencyPercent7 < 70) {
    lines.push(`• **Consistency Goal:** Aim for at least 5 active days next week using a fixed morning study slot.`);
  } else {
    lines.push(`• **Momentum & Revision:** Strong ${s.consistencyPercent7}% weekly consistency! Dedicate one weekend block to PYQs and active recall.`);
  }

  return {
    text: lines.join('\n'),
    action: 'view_progress',
    suggestedActionLabel: '📊 View Study Analytics'
  };
}

module.exports = {
  FREE_DAILY_MESSAGE_LIMIT,
  FREE_DAILY_WORD_LIMIT,
  PREMIUM_RATE_LIMIT_PER_MIN,
  getIstDateKey,
  getNextIstMidnightIso,
  countWords,
  truncateToWordLimit,
  isPersonalizedGuidanceRequest,
  resolveMitraEntitlement,
  checkPremiumRateLimit,
  getUsageSnapshot,
  reserveFreeMessageSlot,
  releaseFreeMessageSlot,
  recordGeneratedWords,
  buildPersonalizedStudyContext,
  generatePersonalizedGuidanceReply
};
