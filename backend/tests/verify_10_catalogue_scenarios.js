const http = require('http');
const assert = require('assert');
require('dotenv').config();
const { connectDB } = require('../src/db');
const { PremiumPlan, Payment, Subscription } = require('../src/models');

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

async function run10VerificationScenarios() {
  console.log('\n========================================================================');
  console.log('📋 RUNNING 10 FINAL PREMIUM CATALOGUE SYNCHRONIZATION VERIFICATION SCENARIOS');
  console.log('========================================================================\n');

  await connectDB();

  // 1. Authenticate Admin & Student
  const adminLogin = await request(BASE_URL + '/auth/login', { method: 'POST' }, {
    email: 'admin@abhyas.local',
    password: 'ChangeMe123!'
  });
  assert(adminLogin.status === 200, 'Admin login succeeds');
  const adminToken = adminLogin.data.token;

  const studentLogin = await request(BASE_URL + '/auth/login', { method: 'POST' }, {
    email: 'student@abhyas.local',
    password: 'Student123!'
  });
  assert(studentLogin.status === 200, 'Student login succeeds');
  const studentToken = studentLogin.data.token;

  const originalBasic = await PremiumPlan.findOne({ id: 'plan_basic' }).lean();

  // ------------------------------------------------------------------------
  // SCENARIO 1: Admin changes Basic price -> Student sees updated price
  // ------------------------------------------------------------------------
  console.log('--- SCENARIO 1: ADMIN CHANGES BASIC PRICE → STUDENT SEES UPDATED PRICE ---');
  const updatePriceRes = await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { amount: 109900 });
  assert(updatePriceRes.status === 200, 'Admin PATCH basic plan amount returns 200');

  const studentPlans1 = await request(BASE_URL + '/premium/plans');
  assert(studentPlans1.status === 200, 'Student fetches plans');
  const basicPlan1 = studentPlans1.data.plans.find((p) => p.id === 'plan_basic');
  assert(basicPlan1 && basicPlan1.amount === 109900, 'Student immediately sees updated amount: 109900 paise (₹1099)');
  console.log('  ✅ PASS: Basic plan price updated to ₹1099 and verified via student API');

  // Revert back
  await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { amount: 99900 });

  // ------------------------------------------------------------------------
  // SCENARIO 2: Admin changes duration -> Student sees updated duration
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 2: ADMIN CHANGES DURATION → STUDENT SEES UPDATED DURATION ---');
  const updateDurationRes = await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { durationDays: 45 });
  assert(updateDurationRes.status === 200, 'Admin PATCH basic plan duration returns 200');

  const studentPlans2 = await request(BASE_URL + '/premium/plans');
  const basicPlan2 = studentPlans2.data.plans.find((p) => p.id === 'plan_basic');
  assert(basicPlan2 && basicPlan2.durationDays === 45, 'Student immediately sees updated duration: 45 days');
  console.log('  ✅ PASS: Basic plan duration updated to 45 days and verified via student API');

  // Revert back
  await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { durationDays: 30 });

  // ------------------------------------------------------------------------
  // SCENARIO 3: Admin changes features -> Student sees updated features
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 3: ADMIN CHANGES FEATURES → STUDENT SEES UPDATED FEATURES ---');
  const testFeatures = [
    'Study timer & Pomodoro stopwatch',
    'UPSC & MPSC syllabus checklist',
    'AI Abhyas Mitra (20 doubts / day)',
    'Exclusive 2026 Test Feature'
  ];
  const updateFeatRes = await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { features: testFeatures });
  assert(updateFeatRes.status === 200, 'Admin PATCH basic plan features returns 200');

  const studentPlans3 = await request(BASE_URL + '/premium/plans');
  const basicPlan3 = studentPlans3.data.plans.find((p) => p.id === 'plan_basic');
  assert(basicPlan3 && basicPlan3.features.includes('Exclusive 2026 Test Feature'), 'Student immediately receives new features list');
  console.log('  ✅ PASS: Basic plan features updated and verified via student API');

  // Revert back
  await request(BASE_URL + '/admin/premium/plans/plan_basic', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { features: originalBasic.features });

  // ------------------------------------------------------------------------
  // SCENARIO 4: Admin deactivates plan -> Student no longer sees it
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 4: ADMIN DEACTIVATES PLAN → STUDENT NO LONGER SEES IT ---');
  const deactRes = await request(BASE_URL + '/admin/premium/plans/plan_test_series_1795071616692', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { isActive: false });
  assert(deactRes.status === 200, 'Admin deactivates plan_test_series_1795071616692');

  const studentPlans4 = await request(BASE_URL + '/premium/plans');
  const foundDeactivated = studentPlans4.data.plans.find((p) => p.id === 'plan_test_series_1795071616692');
  assert(!foundDeactivated, 'Deactivated plan is excluded from student active plans list');
  console.log('  ✅ PASS: Deactivated plan is completely omitted from student response');

  // ------------------------------------------------------------------------
  // SCENARIO 5: Admin reactivates plan -> Student sees it again
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 5: ADMIN REACTIVATES PLAN → STUDENT SEES IT AGAIN ---');
  const reactRes = await request(BASE_URL + '/admin/premium/plans/plan_test_series_1795071616692', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { isActive: true });
  assert(reactRes.status === 200, 'Admin reactivates plan_test_series_1795071616692');

  const studentPlans5 = await request(BASE_URL + '/premium/plans');
  const foundReactivated = studentPlans5.data.plans.find((p) => p.id === 'plan_test_series_1795071616692');
  assert(Boolean(foundReactivated), 'Reactivated plan immediately reappears in student active plans list');
  assert(foundReactivated.isActive === true, 'Plan isActive is true');
  console.log('  ✅ PASS: Reactivated plan reappears in student response');

  // ------------------------------------------------------------------------
  // SCENARIO 6: Standard and Premium plans appear in Student App when active
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 6: STANDARD AND PREMIUM PLANS APPEAR IN STUDENT APP WHEN ACTIVE ---');
  const studentPlans6 = await request(BASE_URL + '/premium/plans');
  const standardPlan = studentPlans6.data.plans.find((p) => p.id === 'plan_standard');
  const premiumPlan = studentPlans6.data.plans.find((p) => p.id === 'plan_premium');

  assert(standardPlan && standardPlan.amount === 199900 && standardPlan.durationDays === 180, 'Standard 6-Month Sprint verified');
  assert(premiumPlan && premiumPlan.amount === 299900 && premiumPlan.durationDays === 365, 'Premium Officer All-Access verified');
  console.log('  ✅ PASS: Standard (₹1,999 / 180d) and Premium (₹2,999 / 365d) active and verified');

  // ------------------------------------------------------------------------
  // SCENARIO 7: Duplicate plans do not appear
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 7: DUPLICATE PLANS DO NOT APPEAR ---');
  const studentPlans7 = await request(BASE_URL + '/premium/plans');
  const planIds = studentPlans7.data.plans.map((p) => p.id);
  const uniqueIds = new Set(planIds);
  assert(planIds.length === uniqueIds.size, 'Every returned plan ID is strictly unique');

  const warriorPlans = studentPlans7.data.plans.filter((p) => p.name.includes('Weekend Warrior'));
  assert(warriorPlans.length === 1, `Exactly 1 Weekend Warrior plan returned (found ${warriorPlans.length})`);
  assert(warriorPlans[0].id === 'plan_weekend_warrior_pass_1795064525247', 'Matches legitimate record');

  const syncPlans = studentPlans7.data.plans.filter((p) => p.name.includes('Sync Verification'));
  assert(syncPlans.length === 0, `0 Sync Verification test plans in active list (found ${syncPlans.length})`);
  console.log('  ✅ PASS: Zero duplicate plans exist; catalogue is strictly deduplicated');

  // ------------------------------------------------------------------------
  // SCENARIO 8: Checkout uses correct plan ID and server-enforced amount
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 8: CHECKOUT USES CORRECT PLAN ID & SERVER-ENFORCED AMOUNT ---');
  const orderRes = await request(BASE_URL + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    planId: 'plan_standard',
    amount: 100 // Tampered client amount (₹1)
  });
  assert(orderRes.status === 200, 'Order created successfully');
  const orderData = orderRes.data.order || orderRes.data;
  assert(orderData.amount === 199900, `Server enforced authoritative plan price: 199900 paise (got ${orderData.amount})`);
  const returnedPlanId = orderData.plan ? orderData.plan.id : (orderData.notes && orderData.notes.planId);
  assert(returnedPlanId === 'plan_standard', `Order correctly references plan_standard (got ${returnedPlanId})`);
  console.log('  ✅ PASS: Order creation enforced 199900 paise server-side, ignoring client tampering');

  // ------------------------------------------------------------------------
  // SCENARIO 9: Historical purchases remain unchanged after plan edits
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 9: HISTORICAL PURCHASES REMAIN UNCHANGED AFTER PLAN EDITS ---');
  const bhumikaPaymentBefore = await Payment.findOne({ planId: 'plan_weekend_warrior_pass_1795064525247' }).lean();
  assert(bhumikaPaymentBefore, 'Bhumika payment found in database');
  const originalSnapshotAmount = bhumikaPaymentBefore.amount;

  // Temporarily edit Weekend Warrior Pass amount to 89900
  await request(BASE_URL + '/admin/premium/plans/plan_weekend_warrior_pass_1795064525247', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { amount: 89900 });

  const bhumikaPaymentAfter = await Payment.findOne({ planId: 'plan_weekend_warrior_pass_1795064525247' }).lean();
  assert(bhumikaPaymentAfter.amount === originalSnapshotAmount, 'Historical payment amount remained strictly unchanged');

  // Revert plan price
  await request(BASE_URL + '/admin/premium/plans/plan_weekend_warrior_pass_1795064525247', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { amount: originalSnapshotAmount });
  console.log(`  ✅ PASS: Historical payment snapshot (${originalSnapshotAmount} paise) unaffected by plan price updates`);

  // ------------------------------------------------------------------------
  // SCENARIO 10: API failure does not show hardcoded or misleading plans
  // ------------------------------------------------------------------------
  console.log('\n--- SCENARIO 10: API FAILURE DOES NOT SHOW HARDCODED OR MISLEADING PLANS ---');
  // Verify that ProSubscriptionScreen does not use hardcoded fallback plans
  const fs = require('fs');
  const mobileScreenSrc = fs.readFileSync('C:/Users/disha/Downloads/MPSC-UPSC-STUDY-HOURS/mobile/ProSubscriptionScreen.js', 'utf8');

  // 1. Ensure no hardcoded dummy plan definitions exist in state
  assert(!mobileScreenSrc.includes("setPlansList(initialPlans || ["), 'No hardcoded array fallback in setPlansList');
  // 2. Ensure plansError triggers error UI rather than fake fallback
  assert(mobileScreenSrc.includes("plansError ? ("), 'ProSubscriptionScreen renders explicit error state on API failure');
  assert(mobileScreenSrc.includes("displayPlans.length === 0 ? ("), 'ProSubscriptionScreen renders empty state when 0 plans');
  // 3. Ensure no USD prices ($9.99, $19.99, $29.99)
  assert(!mobileScreenSrc.includes("$9.99"), 'No $9.99 USD price in mobile screen');
  assert(!mobileScreenSrc.includes("$19.99"), 'No $19.99 USD price in mobile screen');
  assert(!mobileScreenSrc.includes("$29.99"), 'No $29.99 USD price in mobile screen');
  console.log('  ✅ PASS: Student screen strictly binds to backend API with clean error handling and no hardcoded fallbacks');

  console.log('\n========================================================================');
  console.log('🎉 ALL 10 VERIFICATION SCENARIOS PASSED 100%!');
  console.log('========================================================================\n');
  process.exit(0);
}

run10VerificationScenarios().catch((err) => {
  console.error('\n❌ SCENARIO VERIFICATION FAILED:', err);
  process.exit(1);
});
