const assert = require('assert');
const http = require('http');
require('dotenv').config();
const { connectDB } = require('../src/db');
const { PremiumPlan } = require('../src/models');

const BASE_URL = 'http://localhost:4000/api';

function request(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    };

    const req = http.request(reqOpts, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const parsedData = data ? JSON.parse(data) : {};
          resolve({ status: res.statusCode, headers: res.headers, data: parsedData });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, raw: data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// Replicate the exact mobile component functions to test them in Node
const FEATURE_TRANSLATIONS_MR = {
  'Study timer & Pomodoro stopwatch': 'अभ्यास टायमर आणि पोमोडोरो स्टॉपवॉच',
  'UPSC & MPSC syllabus checklist': 'UPSC व MPSC अभ्यासक्रम चेकलिस्ट',
  'Daily study goals & planner': 'दैनिक अभ्यास ध्येय आणि टास्क प्लॅनर',
  '30-Day study streak & analytics': '३०-दिवसीय सातत्य व अभ्यास विश्लेषण',
  'AI Abhyas Mitra (20 doubts / day)': 'AI अभ्यास मित्र (२० शंका / दिवस)',
  'AI Abhyas Mitra (20 doubts/day)': 'AI अभ्यास मित्र (२० शंका / दिवस)',
  'Basic reminder notifications': 'मूलभूत अभ्यास सूचना व स्मरणपत्रे',
  'Everything in Basic Pass': 'बेसिक पास मधील सर्व सुविधा',
  'Everything in Basic plans': 'बेसिक पास मधील सर्व सुविधा',
  'Unlimited study session history': 'अमर्याद अभ्यास सत्र इतिहास नोंदणी',
  'Advanced weekly & monthly analytics': 'प्रगत साप्ताहिक व मासिक विश्लेषण',
  'Custom daily & weekly study targets': 'दैनिक व साप्ताहिक सानुकूल अभ्यास ध्येय',
  'Smart study planner & routines': 'स्मार्ट अभ्यास नियोजक व वेळापत्रक',
  'AI Abhyas Mitra (60 doubts / day)': 'AI अभ्यास मित्र मार्गदर्शन (६० शंका / दिवस)',
  'AI Abhyas Mitra (60 doubts/day)': 'AI अभ्यास मित्र मार्गदर्शन (६० शंका / दिवस)',
  'Cloud backup & multi-device sync': 'क्लाउड बॅकअप व मल्टी-डिव्हाइस सिंक',
  'Downloadable PDF study reports': 'अभ्यास अहवाल पीडीएफ डाउनलोड',
  'Everything in Standard & Basic Pass': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Everything in Standard & Basic PLUS:': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Everything in Standard & Basic plans': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Unlimited 24/7 AI Abhyas Mitra mentor': 'अमर्याद २४/७ AI अभ्यास मित्र मार्गदर्शक',
  'AI GS Mains Answer Evaluation & rubric': 'AI मुख्य परीक्षा उत्तर तपासणी व गुणदान',
  '25+ Years solved Prelims & Mains PYQs': '२५+ वर्षे सोडवलेले पूर्व व मुख्य PYQ संच',
  'High-res offline Mindmaps & PDFs': 'सर्व विषयांचे हाय-डेफिनिशन offline माइंडमॅप्स',
  'Annual performance reports & heatmaps': 'वार्षिक कामगिरी अहवाल व प्रगती हीटमॅप',
  'Zen focus binaural study beats': 'सखोल एकाग्रता झेन ऑडिओ व बीट्स',
  'Priority VIP Mentor Helpdesk (< 2 hrs)': 'प्राधान्य व्हीआयपी तिकीट मदत (< २ तास)',
  'Full-length 10 Prelims Mock Tests': '१० संपूर्ण प्रिलिम्स मॉक टेस्ट',
  'Instant state-level percentile rank': 'त्वरित राज्यस्तरीय पर्सेंटाइल रँक',
  'Topic-wise weak area diagnostics': 'विषयनिहाय कमकुवत घटकांचे विश्लेषण',
  'Downloadable answer keys': 'डाउनलोड करण्यायोग्य उत्तरतालिका',
  'All Mock Tests': 'सर्व सराव परीक्षा',
  '24/7 AI Mentor': '२४/७ AI मेंटर',
  'Subject Mindmaps': 'विषयनिहाय माइंडमॅप्स',
  'Weekend test series': 'वीकेंड टेस्ट सिरीज व मॉक पेपर्स',
  'Recorded sessions': 'रेकॉर्ड केलेले मार्गदर्शन सत्र',
  'All UPSC/MPSC Mock Tests': 'सर्व UPSC/MPSC मॉक टेस्ट संच',
  'AI GS Answer Evaluation': 'AI सामान्य अध्ययन उत्तर तपासणी',
  'High-Res Offline Mindmaps': 'सर्व विषयांचे ऑफलाइन माइंडमॅप्स'
};

function translateFeature(feature, lang) {
  if (lang !== 'mr' || typeof feature !== 'string') return feature;
  return FEATURE_TRANSLATIONS_MR[feature.trim()] || feature;
}

function normalizePlan(rawPlan, lang) {
  if (!rawPlan) return null;
  const id = rawPlan.id || rawPlan._id;
  const name = rawPlan.name || 'Premium Plan';
  const amountPaise = Number(rawPlan.amount || 0);
  const priceRupees = Math.round(amountPaise / 100);
  const formattedPrice = `₹${priceRupees.toLocaleString('en-IN')}`;
  const durationDays = Number(rawPlan.durationDays || 30);
  const categoryRaw = String(rawPlan.category || 'custom').toLowerCase();
  const tag = rawPlan.tag || '';
  const description = rawPlan.description || '';

  let durationLabel = '';
  let periodDesc = '';
  let durationSubtext = '';

  if (durationDays === 365) {
    durationLabel = lang === 'mr' ? '/वर्ष' : '/year';
    periodDesc = lang === 'mr' ? '१२ महिने (३६५ दिवस) ऑल-एक्सेस पास' : '12 Months (365 Days) Annual All-Access';
    const perMo = Math.round(priceRupees / 12);
    durationSubtext =
      lang === 'mr'
        ? `३६५ दिवस • फक्त ₹${perMo.toLocaleString('en-IN')}/महिना`
        : `365 Days • Just ₹${perMo.toLocaleString('en-IN')}/mo`;
  } else if (durationDays === 180) {
    durationLabel = lang === 'mr' ? '/६ महिने' : '/6 months';
    periodDesc = lang === 'mr' ? '६ महिने (१८० दिवस) प्रगत अभ्यास तयारी' : '6 Months (180 Days) Preparation Sprint';
    durationSubtext = lang === 'mr' ? '१८० दिवस अभ्यास पास' : '180 Days Study Pass';
  } else if (durationDays === 90) {
    durationLabel = lang === 'mr' ? '/९० दिवस' : '/90 days';
    periodDesc = lang === 'mr' ? '९० दिवस सराव व टेस्ट सिरीज' : '90 Days Test Series Pass';
    durationSubtext = lang === 'mr' ? '९० दिवस अभ्यास पास' : '90 Days Pass';
  } else if (durationDays === 30) {
    if (name.toLowerCase().includes('weekend') || name.toLowerCase().includes('warrior')) {
      durationLabel = lang === 'mr' ? '/३० दिवस' : '/30 days';
      periodDesc = lang === 'mr' ? '३० दिवस वीकेंड क्रॅश कोर्स' : '30 Days Weekend Crash Course';
      durationSubtext = lang === 'mr' ? '३० दिवस वैधता' : '30 Days Validity';
    } else {
      durationLabel = lang === 'mr' ? '/महिना' : '/month';
      periodDesc = lang === 'mr' ? '३० दिवस (१ महिना) अभ्यास पास' : '30 Days (1 Month) Starter Billing';
      durationSubtext = lang === 'mr' ? '३० दिवस अभ्यास पास' : '30 Days Study Pass';
    }
  } else {
    durationLabel = lang === 'mr' ? `/${durationDays} दिवस` : `/${durationDays} days`;
    periodDesc = lang === 'mr' ? `${durationDays} दिवस अभ्यास पास` : `${durationDays} Days Pass`;
    durationSubtext = lang === 'mr' ? `${durationDays} दिवस वैधता` : `${durationDays} Days Validity`;
  }

  let localizedTitle = name;
  if (lang === 'mr') {
    if (id === 'plan_basic' || (name.includes('Basic') && !name.includes('Warrior'))) {
      localizedTitle = 'बेसिक अभ्यास पास';
    } else if (id === 'plan_standard' || (name.includes('Standard') && !name.includes('Series'))) {
      localizedTitle = 'स्टँडर्ड ६-महिने बूस्टर पास';
    } else if (id === 'plan_premium' || (name.includes('Premium') && !name.includes('Warrior'))) {
      localizedTitle = 'प्रीमियम अधिकारी वार्षिक ऑल-एक्सेस';
    } else if (name.toLowerCase().includes('weekend') || name.toLowerCase().includes('warrior')) {
      localizedTitle = 'वीकेंड वॉरियर पास';
    } else if (name.toLowerCase().includes('test series')) {
      localizedTitle = 'टेस्ट सिरीज पास';
    }
  }

  const rawFeatures = Array.isArray(rawPlan.features) ? rawPlan.features : [];
  const localizedFeatures = rawFeatures.map((f) => translateFeature(f, lang));

  return {
    ...rawPlan,
    id,
    name,
    title: localizedTitle,
    amount: amountPaise,
    price: priceRupees,
    currency: rawPlan.currency || 'INR',
    currencySymbol: '₹',
    priceLabel: formattedPrice,
    durationDays,
    durationLabel,
    periodDesc,
    durationSubtext,
    category: categoryRaw.toUpperCase(),
    categoryRaw,
    tag,
    description,
    features: localizedFeatures,
    rawFeatures,
    isActive: rawPlan.isActive !== false
  };
}

function computeDisplayPlans(rawPlans, lang = 'en') {
  const normalizedPlansList = (rawPlans || []).map((p) => normalizePlan(p, lang)).filter(Boolean);
  const activePlans = normalizedPlansList.filter((p) => p.isActive !== false);

  const priority = ['plan_basic', 'plan_standard', 'plan_premium'];
  const core = [];
  for (const pid of priority) {
    const match = activePlans.find((p) => p.id === pid);
    if (match) core.push(match);
  }
  const additional = activePlans.filter((p) => !priority.includes(p.id));

  return [...core, ...additional];
}

async function runMobileCatalogueValidation() {
  console.log('\n========================================================================');
  console.log('📱 VALIDATING STUDENT PREMIUM MOBILE PLAN CATALOGUE INTEGRATION');
  console.log('========================================================================\n');

  await connectDB();

  // 1. Fetch live plans from Backend API
  const apiRes = await request(BASE_URL + '/premium/plans');
  assert(apiRes.status === 200, 'GET /api/premium/plans returns 200');
  const backendPlans = apiRes.data.plans;
  console.log(`[API Response] ${backendPlans.length} active plans returned:`);
  backendPlans.forEach((p) => {
    console.log(` - ID: "${p.id}" | Name: "${p.name}" | ₹${p.amount / 100} | ${p.durationDays}d | Tag: "${p.tag}"`);
  });

  // 2. Validate computeDisplayPlans in English
  console.log('\n--- VERIFYING ENGLISH DISPLAY PLANS ---');
  const displayPlansEn = computeDisplayPlans(backendPlans, 'en');
  console.log(`Rendered cards count: ${displayPlansEn.length}`);
  assert(displayPlansEn.length === backendPlans.length, `Every active backend plan is rendered (${displayPlansEn.length} === ${backendPlans.length})`);

  // Verify each active plan is present exactly once
  const expectedPlanIds = [
    'plan_basic',
    'plan_standard',
    'plan_premium',
    'plan_weekend_warrior_pass_1795064525247',
    'plan_test_series_1795071616692'
  ];

  for (const expId of expectedPlanIds) {
    const matches = displayPlansEn.filter((p) => p.id === expId);
    assert(matches.length === 1, `Plan "${expId}" appears exactly once (found ${matches.length})`);
    console.log(`  ✅ PASS: Plan "${expId}" is rendered exactly once`);
  }

  // 3. Specifically verify requirements 6.1 - 6.4
  console.log('\n--- VERIFYING SPECIFIC PLAN ATTRIBUTES (REQUIREMENT 6) ---');
  // 6.1 Standard 6-Month Sprint appears at ₹1,999 / 180 days
  const std = displayPlansEn.find((p) => p.id === 'plan_standard');
  assert(std, 'Standard plan found');
  assert(std.price === 1999 && std.priceLabel === '₹1,999', 'Standard price is ₹1,999');
  assert(std.durationDays === 180, 'Standard duration is 180 days');
  assert(std.durationSubtext === '180 Days Study Pass', 'Standard duration subtext verified');
  console.log('  ✅ PASS: Standard 6-Month Sprint verified at ₹1,999 / 180 days');

  // 6.2 Premium Officer All-Access appears at ₹2,999 / 365 days
  const prem = displayPlansEn.find((p) => p.id === 'plan_premium');
  assert(prem, 'Premium plan found');
  assert(prem.price === 2999 && prem.priceLabel === '₹2,999', 'Premium price is ₹2,999');
  assert(prem.durationDays === 365, 'Premium duration is 365 days');
  assert(prem.durationSubtext.includes('365 Days'), 'Premium duration subtext verified');
  console.log('  ✅ PASS: Premium Officer All-Access verified at ₹2,999 / 365 days');

  // 6.3 Test Series appears at ₹699 / 90 days
  const testSer = displayPlansEn.find((p) => p.id === 'plan_test_series_1795071616692');
  assert(testSer, 'Test Series plan found');
  assert(testSer.price === 699 && testSer.priceLabel === '₹699', 'Test series price is ₹699');
  assert(testSer.durationDays === 90, 'Test series duration is 90 days');
  assert(testSer.durationSubtext === '90 Days Pass', 'Test series duration subtext verified');
  console.log('  ✅ PASS: Test Series verified at ₹699 / 90 days');

  // 6.4 Weekend Warrior displays its actual database price (₹40) and duration (30 days), NOT hardcoded monthly label
  const warrior = displayPlansEn.find((p) => p.id === 'plan_weekend_warrior_pass_1795064525247');
  assert(warrior, 'Weekend Warrior plan found');
  assert(warrior.price === 40 && warrior.priceLabel === '₹40', `Weekend Warrior price is ₹40 (got ${warrior.priceLabel})`);
  assert(warrior.durationDays === 30, 'Weekend Warrior duration is 30 days');
  assert(warrior.durationSubtext === '30 Days Validity', `Weekend Warrior duration subtext is "30 Days Validity" (got "${warrior.durationSubtext}")`);
  assert(!warrior.durationSubtext.includes('month'), 'Weekend Warrior does not have a generic monthly label');
  console.log('  ✅ PASS: Weekend Warrior verified at ₹40 / 30 days validity (no monthly label)');

  // 4. Validate Marathi localization
  console.log('\n--- VERIFYING MARATHI LOCALIZATION ---');
  const displayPlansMr = computeDisplayPlans(backendPlans, 'mr');
  const warriorMr = displayPlansMr.find((p) => p.id === 'plan_weekend_warrior_pass_1795064525247');
  assert(warriorMr.title === 'वीकेंड वॉरियर पास', `Weekend warrior title in Marathi is "वीकेंड वॉरियर पास" (got "${warriorMr.title}")`);
  assert(warriorMr.durationSubtext === '३० दिवस वैधता', `Weekend warrior duration subtext in Marathi is "३० दिवस वैधता" (got "${warriorMr.durationSubtext}")`);

  const premMr = displayPlansMr.find((p) => p.id === 'plan_premium');
  assert(premMr.title === 'प्रीमियम अधिकारी वार्षिक ऑल-एक्सेस', 'Premium title in Marathi is correct');
  assert(premMr.features.includes('अमर्याद २४/७ AI अभ्यास मित्र मार्गदर्शक'), 'Marathi feature translation verified');
  console.log('  ✅ PASS: Marathi titles, durations, and features properly localized');

  // 5. Inactive plan filtering test
  console.log('\n--- VERIFYING INACTIVE PLAN FILTERING ---');
  const plansWithInactive = [
    ...backendPlans,
    {
      id: 'plan_inactive_test_123',
      name: 'Expired Promo Pass',
      amount: 19900,
      durationDays: 7,
      isActive: false
    }
  ];
  const renderedWithInactive = computeDisplayPlans(plansWithInactive, 'en');
  const foundInactive = renderedWithInactive.find((p) => p.id === 'plan_inactive_test_123');
  assert(!foundInactive, 'Inactive plan is strictly omitted from display plans');
  console.log('  ✅ PASS: Inactive plans are excluded from rendering');

  // 6. Checkout Plan ID preservation test
  console.log('\n--- VERIFYING CHECKOUT PLAN ID INTEGRITY ---');
  for (const plan of displayPlansEn) {
    assert(Boolean(plan.id), `Plan ${plan.name} has valid ID: ${plan.id}`);
    assert(!plan.id.includes('undefined'), `Plan ID ${plan.id} is clean`);
  }
  console.log('  ✅ PASS: Every card preserves original MongoDB plan ID for checkout');

  console.log('\n========================================================================');
  console.log('🎉 ALL STUDENT MOBILE PLAN CATALOGUE TESTS PASSED 100%!');
  console.log('========================================================================\n');
  process.exit(0);
}

runMobileCatalogueValidation().catch((err) => {
  console.error('\n❌ VALIDATION FAILED:', err);
  process.exit(1);
});
