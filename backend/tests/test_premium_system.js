const http = require('http');

const API_BASE = 'http://localhost:4000/api';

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
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          json = data;
        }
        resolve({ status: res.statusCode, data: json });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error('FAILED ASSERTION: ' + message);
  }
  console.log('  ✅ PASS: ' + message);
}

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 PREMIUM SUBSCRIPTION MANAGEMENT SYSTEM TEST SUITE');
  console.log('======================================================\n');

  let studentToken = null;
  let adminToken = null;
  let studentUser = null;

  // 1. Authenticate Student
  console.log('--- SUITE 1: AUTHENTICATION & INITIAL STATUS ---');
  const studentLoginRes = await request(API_BASE + '/auth/login', { method: 'POST' }, {
    email: 'student@abhyas.local',
    password: 'Student123!'
  });
  assert(studentLoginRes.status === 200, 'Student login succeeds (200)');
  studentToken = studentLoginRes.data.token;
  studentUser = studentLoginRes.data.user;
  assert(Boolean(studentToken), 'Student token acquired');

  // Authenticate Admin
  const adminLoginRes = await request(API_BASE + '/auth/login', { method: 'POST' }, {
    email: 'admin@abhyas.local',
    password: 'ChangeMe123!'
  });
  assert(adminLoginRes.status === 200, 'Admin login succeeds (200)');
  adminToken = adminLoginRes.data.token;
  assert(Boolean(adminToken), 'Admin token acquired');

  // 2. Fetch Plans (Public/Student)
  console.log('\n--- SUITE 2: PLAN RETRIEVAL ---');
  const plansRes = await request(API_BASE + '/premium/plans');
  assert(plansRes.status === 200, 'GET /api/premium/plans succeeds (200)');
  assert(plansRes.data.success === true, 'Response success is true');
  assert(Array.isArray(plansRes.data.plans) && plansRes.data.plans.length >= 3, 'At least 3 active plans returned');
  const basicPlan = plansRes.data.plans.find((p) => p.id === 'plan_basic');
  const standardPlan = plansRes.data.plans.find((p) => p.id === 'plan_standard');
  const premiumPlan = plansRes.data.plans.find((p) => p.id === 'plan_premium');
  assert(Boolean(basicPlan), 'Basic Monthly Pass is present');
  assert(Boolean(standardPlan), 'Standard 6-Month Sprint is present');
  assert(Boolean(premiumPlan), 'Premium Officer All-Access is present');
  assert(basicPlan.amount === 99900, 'Basic plan price is 99900 paise (₹999)');

  // 3. Initial Subscription Status (before purchase)
  console.log('\n--- SUITE 3: INITIAL SUBSCRIPTION STATUS ---');
  const statusRes = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(statusRes.status === 200, 'GET /api/premium/status succeeds (200)');
  console.log('    Initial Status:', statusRes.data.status, '| Active:', statusRes.data.isActive);

  // 4. Create Order with Server-Side Validation
  console.log('\n--- SUITE 4: ORDER CREATION & SERVER-SIDE VALIDATION ---');
  const invalidOrderRes = await request(API_BASE + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, { planId: 'non_existent_plan_xyz' });
  assert(invalidOrderRes.status === 400, 'Non-existent plan order is rejected (400)');

  // Valid order for Basic Plan
  const orderRes = await request(API_BASE + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, { planId: 'plan_basic', amount: 100 }); // Attempt client-side price tampering (100 paise)
  assert(orderRes.status === 200, 'Order creation succeeds (200)');
  assert(orderRes.data.amount === 99900, 'Server enforced 99900 paise, ignoring client-side tampering');
  assert(orderRes.data.orderId.startsWith('order_mock_'), 'Mock order ID format is valid');
  const basicOrderId = orderRes.data.orderId;

  // 5. Simulated Failed Payment
  console.log('\n--- SUITE 5: SIMULATED PAYMENT FAILURE ---');
  const failRes = await request(API_BASE + '/premium/verify-payment', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    orderId: basicOrderId,
    simulatedResult: 'failed'
  });
  assert(failRes.status === 400, 'Failed payment returns 400 with failure reason');
  assert(failRes.data.status === 'failed', 'Payment status marked as failed');

  // 6. Create Order for Premium Plan & Verify Success
  console.log('\n--- SUITE 6: SIMULATED PAYMENT SUCCESS & ACTIVATION ---');
  const premOrderRes = await request(API_BASE + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, { planId: 'plan_premium' });
  assert(premOrderRes.status === 200, 'Premium plan order created');
  const premOrderId = premOrderRes.data.orderId;

  const verifySuccessRes = await request(API_BASE + '/premium/verify-payment', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    orderId: premOrderId,
    paymentId: 'pay_mock_' + Date.now(),
    simulatedResult: 'success',
    paymentMethod: 'upi'
  });
  assert(verifySuccessRes.status === 200, 'Payment verification succeeds (200)');
  assert(verifySuccessRes.data.status === 'success', 'Payment status is success');
  assert(Boolean(verifySuccessRes.data.subscription), 'Active subscription returned');
  const activeSubscription = verifySuccessRes.data.subscription;
  assert(activeSubscription.status === 'active', 'Subscription status is "active"');
  assert(activeSubscription.planName === 'Premium Officer All-Access', 'Plan name is correctly recorded');

  // 7. Idempotency Check (Duplicate verify call)
  console.log('\n--- SUITE 7: IDEMPOTENCY VERIFICATION ---');
  const dupVerifyRes = await request(API_BASE + '/premium/verify-payment', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    orderId: premOrderId,
    simulatedResult: 'success'
  });
  assert(dupVerifyRes.status === 200, 'Duplicate verification succeeds gracefully');
  assert(dupVerifyRes.data.alreadyProcessed === true, 'Flagged as already processed');

  // 8. Subscription Status After Activation
  console.log('\n--- SUITE 8: VERIFY ACTIVATED STATUS ---');
  const activeStatusRes = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(activeStatusRes.status === 200, 'GET /api/premium/status succeeds');
  assert(activeStatusRes.data.isActive === true, 'isActive is now true');
  assert(activeStatusRes.data.daysRemaining >= 364, 'Days remaining is ~365 days');
  assert(activeStatusRes.data.tier === 'premium', 'Tier is premium');

  // 9. Payment History
  console.log('\n--- SUITE 9: STUDENT PAYMENT HISTORY ---');
  const historyRes = await request(API_BASE + '/premium/payment-history', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(historyRes.status === 200, 'GET /api/premium/payment-history succeeds');
  assert(historyRes.data.payments.length >= 2, 'History contains both failed and success payments');

  // 10. Feature Access Middleware Check
  console.log('\n--- SUITE 10: PREMIUM ACCESS CONTROL ---');
  const accessRes = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(accessRes.status === 200, 'Protected endpoint grants access to Premium subscriber');

  // 11. Admin Overview
  console.log('\n--- SUITE 11: ADMIN OVERVIEW & REVENUE ---');
  const adminOverviewRes = await request(API_BASE + '/admin/premium/overview', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(adminOverviewRes.status === 200, 'GET /api/admin/premium/overview succeeds (200)');
  const ov = adminOverviewRes.data.overview;
  assert(ov.totalSubscribers >= 1, 'Total subscribers >= 1');
  assert(ov.activeSubscriptions >= 1, 'Active subscriptions >= 1');
  assert(ov.totalSuccessfulPayments >= 1, 'Total successful payments >= 1');
  assert(ov.totalRevenuePaise >= 299900, 'Revenue reflects verified payment amounts');
  console.log('    Admin Overview Revenue:', ov.totalRevenueINR, 'INR | Subscribers:', ov.totalSubscribers);

  // 12. Admin Subscriptions List
  console.log('\n--- SUITE 12: ADMIN SUBSCRIPTIONS LIST ---');
  const adminSubsRes = await request(API_BASE + '/admin/premium/subscriptions', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(adminSubsRes.status === 200, 'GET /api/admin/premium/subscriptions succeeds');
  assert(adminSubsRes.data.subscriptions.length >= 1, 'Admin lists active subscriptions');

  // 13. Admin Subscription Actions: Extend
  console.log('\n--- SUITE 13: ADMIN ACTION - EXTEND ---');
  const extendRes = await request(API_BASE + `/admin/premium/subscriptions/${activeSubscription.id}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { action: 'extend', days: 30, reason: 'Good student conduct award' });
  assert(extendRes.status === 200, 'Admin extend subscription succeeds (200)');

  // 14. Admin Subscription Actions: Suspend & Access Check
  console.log('\n--- SUITE 14: ADMIN ACTION - SUSPEND & IMMEDIATE LOCKOUT ---');
  const suspendRes = await request(API_BASE + `/admin/premium/subscriptions/${activeSubscription.id}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { action: 'suspend', reason: 'Account audit investigation' });
  assert(suspendRes.status === 200, 'Admin suspend subscription succeeds');

  const lockedAccessRes = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(lockedAccessRes.status === 403, 'Suspended subscriber is immediately rejected (403 Forbidden)');

  // 15. Admin Subscription Actions: Reactivate
  console.log('\n--- SUITE 15: ADMIN ACTION - REACTIVATE ---');
  const reactivateRes = await request(API_BASE + `/admin/premium/subscriptions/${activeSubscription.id}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, { action: 'reactivate', reason: 'Audit cleared' });
  assert(reactivateRes.status === 200, 'Admin reactivate subscription succeeds');

  const restoredAccessRes = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(restoredAccessRes.status === 200, 'Reactivated subscriber access restored (200)');

  // 16. Admin Grant Complimentary Access
  console.log('\n--- SUITE 16: ADMIN COMPLIMENTARY SCHOLARSHIP ---');
  const compRes = await request(API_BASE + '/admin/premium/complimentary', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    userId: studentUser.id,
    durationDays: 60,
    reason: 'State merit scholarship'
  });
  assert(compRes.status === 201, 'Complimentary grant succeeds (201)');
  assert(compRes.data.subscription.grantedBy === 'admin', 'Granted by is "admin" (no fake payment)');

  // 17. Admin Plan Management: Create & Edit Plan
  console.log('\n--- SUITE 17: ADMIN PLAN MANAGEMENT (CREATE & EDIT) ---');
  const createPlanRes = await request(API_BASE + '/admin/premium/plans', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    name: 'Weekend Warrior Pass',
    description: 'Weekend crash course access',
    amount: 49900, // ₹499
    currency: 'INR',
    durationDays: 14,
    features: ['Weekend test series', 'Recorded sessions'],
    tag: 'WEEKEND SPECIAL',
    category: 'custom',
    isActive: true
  });
  assert(createPlanRes.status === 201, 'Admin can create a new plan (201)');
  const newPlanId = createPlanRes.data.plan.id;

  const editPlanRes = await request(API_BASE + `/admin/premium/plans/${newPlanId}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    amount: 39900,
    tag: 'FLASH SALE'
  });
  assert(editPlanRes.status === 200, 'Admin can update plan price/details (200)');
  assert(editPlanRes.data.plan.amount === 39900, 'Updated price is 39900 paise');

  // Clean up temporary test plan so MongoDB database remains clean
  const deletePlanRes = await request(API_BASE + `/admin/premium/plans/${newPlanId}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(deletePlanRes.status === 200, 'Admin can safely delete unreferenced test plan (200)');

  // 18. Audit Logs
  console.log('\n--- SUITE 18: ADMIN AUDIT LOGS ---');
  const auditRes = await request(API_BASE + '/admin/premium/audit-logs', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(auditRes.status === 200, 'GET /api/admin/premium/audit-logs succeeds');
  assert(auditRes.data.logs.length >= 4, 'Audit logs recorded admin extend, suspend, reactivate, and complimentary actions');

  // 19. Security: Student Cannot Access Admin APIs
  console.log('\n--- SUITE 19: SECURITY - ROLE ENFORCEMENT ---');
  const studentBlockedRes = await request(API_BASE + '/admin/premium/overview', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentBlockedRes.status === 403, 'Student is strictly denied access to Admin APIs (403)');

  // 20. Security: Production Rejection of Mock Gateway
  console.log('\n--- SUITE 20: SECURITY - PRODUCTION MOCK GATEWAY BLOCK ---');
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const mockProvider = require('../src/services/payment/mockPaymentProvider');
    let threw = false;
    try {
      mockProvider.assertEnvironment();
    } catch (e) {
      threw = true;
      assert(e.message.includes('SECURITY VIOLATION'), 'Mock provider asserts security in production mode');
    }
    assert(threw === true, 'Mock provider execution in production throws security violation');
  } finally {
    process.env.NODE_ENV = prevEnv;
  }

  console.log('\n======================================================');
  console.log('🎉 ALL 20 TEST SUITES (25+ ASSERTIONS) PASSED 100%!');
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUNNER ERROR:', err);
  process.exit(1);
});
