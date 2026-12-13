const http = require('http');

const API_BASE = 'http://localhost:4000/api';

function request(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const reqOptions = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname + parsedUrl.search,
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    };

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(data);
        } catch {
          parsed = data;
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: parsed
        });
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

async function runSyncTests() {
  console.log('\n========================================================================');
  console.log('🔄 TWO-WAY PREMIUM SYNCHRONIZATION TEST SUITE (STUDENT APP ↔ ADMIN PANEL)');
  console.log('========================================================================\n');

  let studentToken = null;
  let adminToken = null;
  let studentUser = null;
  let activeSubId = null;

  // -------------------------------------------------------------
  // PREPARATION: LOGIN BOTH STUDENT AND ADMIN
  // -------------------------------------------------------------
  console.log('--- 0. SETUP: AUTHENTICATING TEST ACTORS ---');
  const studentLogin = await request(API_BASE + '/auth/login', { method: 'POST' }, {
    email: 'student@abhyas.local',
    password: 'Student123!'
  });
  assert(studentLogin.status === 200, 'Student authenticates successfully (200)');
  studentToken = studentLogin.data.token;
  studentUser = studentLogin.data.user;
  assert(Boolean(studentToken), 'Student token obtained');

  const adminLogin = await request(API_BASE + '/auth/login', { method: 'POST' }, {
    email: 'admin@abhyas.local',
    password: 'ChangeMe123!'
  });
  assert(adminLogin.status === 200, 'Admin authenticates successfully (200)');
  adminToken = adminLogin.data.token;
  assert(Boolean(adminToken), 'Admin token obtained');

  // -------------------------------------------------------------
  // SCENARIO 1: ADMIN GRANTS COMPLIMENTARY PREMIUM ACCESS
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 1: ADMIN GRANTS COMPLIMENTARY ACCESS → STUDENT APP REFLECTS ---');
  const compRes = await request(API_BASE + '/admin/premium/complimentary', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    userId: studentUser.id,
    studentId: studentUser.id,
    planId: 'plan_basic',
    durationDays: 30,
    notes: 'Two-way sync test grant'
  });
  assert(compRes.status === 201, 'Admin grants complimentary access (201 Created)');
  assert(compRes.data.success === true, 'Grant response has success: true');
  activeSubId = compRes.data.subscription?.id;
  assert(Boolean(activeSubId), 'Subscription ID returned by grant: ' + activeSubId);

  // Student checks status
  const studentStatusAfterGrant = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterGrant.status === 200, 'Student GET /api/premium/status returns 200');
  assert(studentStatusAfterGrant.data.isActive === true, 'Student status isActive is true');
  assert(studentStatusAfterGrant.data.status === 'active', 'Student status is "active"');
  assert(studentStatusAfterGrant.data.tier === 'premium', 'Student tier is "premium"');
  assert(studentStatusAfterGrant.data.daysRemaining >= 29, 'Student has ~30 days remaining');

  // Student checks /api/me
  const studentMeAfterGrant = await request(API_BASE + '/me', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentMeAfterGrant.status === 200, 'Student GET /api/me returns 200');
  assert(studentMeAfterGrant.data.user?.subscriptionTier === 'premium', 'User.subscriptionTier is synchronized to "premium"');

  // Student accesses premium-only feature
  const studentFeatureAfterGrant = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentFeatureAfterGrant.status === 200, 'Student has access to premium-only feature (200 OK)');
  assert(studentFeatureAfterGrant.data.hasAccess === true, 'Feature access hasAccess is true');

  // -------------------------------------------------------------
  // SCENARIO 2: ADMIN EXTENDS SUBSCRIPTION
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 2: ADMIN EXTENDS SUBSCRIPTION → STUDENT SEES INCREASED DAYS ---');
  const extendRes = await request(API_BASE + '/admin/premium/subscriptions/' + activeSubId, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    action: 'extend',
    extensionDays: 15,
    notes: 'Sync test 15-day extension'
  });
  assert(extendRes.status === 200, 'Admin extends subscription (200 OK)');
  assert(extendRes.data.success === true, 'Extend response indicates success');

  // Student verifies extended validity
  const studentStatusAfterExtend = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterExtend.status === 200, 'Student status returns 200');
  assert(studentStatusAfterExtend.data.daysRemaining >= 44, 'Days remaining increased to >= 44 days (got ' + studentStatusAfterExtend.data.daysRemaining + ')');

  // -------------------------------------------------------------
  // SCENARIO 3: ADMIN SUSPENDS SUBSCRIPTION
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 3: ADMIN SUSPENDS SUBSCRIPTION → STUDENT IMMEDIATELY LOSES ACCESS ---');
  const suspendRes = await request(API_BASE + '/admin/premium/subscriptions/' + activeSubId, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    action: 'suspend',
    notes: 'Suspended for verification test'
  });
  assert(suspendRes.status === 200, 'Admin suspends subscription (200 OK)');

  // Student status reflects suspended
  const studentStatusAfterSuspend = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterSuspend.status === 200, 'Student status returns 200');
  assert(studentStatusAfterSuspend.data.isActive === false, 'Student isActive is now false');
  assert(studentStatusAfterSuspend.data.status === 'suspended', 'Student status is "suspended"');

  // Student /api/me tier is free
  const studentMeAfterSuspend = await request(API_BASE + '/me', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentMeAfterSuspend.data.user?.subscriptionTier === 'free', 'Student /api/me reverted to "free" tier');

  // Student feature access rejected (403)
  const studentFeatureAfterSuspend = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentFeatureAfterSuspend.status === 403, 'Premium feature access is blocked with 403 Forbidden');
  assert(studentFeatureAfterSuspend.data.code === 'PREMIUM_REQUIRED', 'Response error code is PREMIUM_REQUIRED');

  // -------------------------------------------------------------
  // SCENARIO 4: ADMIN REACTIVATES SUBSCRIPTION
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 4: ADMIN REACTIVATES SUBSCRIPTION → ACCESS RESTORED ---');
  const reactivateRes = await request(API_BASE + '/admin/premium/subscriptions/' + activeSubId, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    action: 'reactivate',
    notes: 'Reactivated after test check'
  });
  assert(reactivateRes.status === 200, 'Admin reactivates subscription (200 OK)');

  // Student status returns active
  const studentStatusAfterReactivate = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterReactivate.data.isActive === true, 'Student isActive is true again');
  assert(studentStatusAfterReactivate.data.status === 'active', 'Student status is "active"');

  // Feature access restored (200)
  const studentFeatureAfterReactivate = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentFeatureAfterReactivate.status === 200, 'Student feature access restored (200 OK)');

  // -------------------------------------------------------------
  // SCENARIO 5: ADMIN REVOKES SUBSCRIPTION
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 5: ADMIN REVOKES SUBSCRIPTION → ACCESS TERMINATED ---');
  const revokeRes = await request(API_BASE + '/admin/premium/subscriptions/' + activeSubId, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    action: 'revoke',
    notes: 'Revoked for test scenario 5'
  });
  assert(revokeRes.status === 200, 'Admin revokes subscription (200 OK)');

  // Student status reflects revoked
  const studentStatusAfterRevoke = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterRevoke.data.isActive === false, 'Student isActive is false');
  assert(studentStatusAfterRevoke.data.status === 'revoked', 'Student status is "revoked"');

  // /api/me returns free
  const studentMeAfterRevoke = await request(API_BASE + '/me', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentMeAfterRevoke.data.user?.subscriptionTier === 'free', 'Student tier is "free"');

  // Access blocked (403)
  const studentFeatureAfterRevoke = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentFeatureAfterRevoke.status === 403, 'Premium access blocked after revocation (403)');

  // -------------------------------------------------------------
  // SCENARIO 6: STUDENT COMPLETES PAYMENT → ADMIN SYNCHRONIZATION
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 6: STUDENT PURCHASES PREMIUM → ADMIN SEES RECORD & REVENUE ---');
  // Student creates order
  const orderRes = await request(API_BASE + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    planId: 'plan_standard'
  });
  assert(orderRes.status === 200, 'Student creates payment order (200 OK)');
  const order = orderRes.data.order || orderRes.data;
  assert(Boolean(order && order.orderId), 'Valid order returned: ' + order?.orderId);

  // Student completes simulated payment
  const verifyRes = await request(API_BASE + '/premium/verify-payment', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    orderId: order.orderId,
    paymentId: order.paymentId,
    simulatedResult: 'success',
    paymentMethod: 'upi'
  });
  assert(verifyRes.status === 200, 'Payment verification succeeds (200 OK)');
  assert(verifyRes.data.status === 'success', 'Payment status is "success"');
  const purchasedSubId = verifyRes.data.subscription?.id;
  assert(Boolean(purchasedSubId), 'New subscription created: ' + purchasedSubId);

  // Student is now active premium
  const studentStatusAfterPurchase = await request(API_BASE + '/premium/status', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentStatusAfterPurchase.data.isActive === true, 'Student status isActive is true');
  assert(studentStatusAfterPurchase.data.planName === 'Standard 6-Month Sprint', 'Active plan is Standard Sprint');

  // Admin verifies new subscription record
  const adminSubsRes = await request(API_BASE + '/admin/premium/subscriptions?limit=100', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(adminSubsRes.status === 200, 'Admin fetches subscriptions (200 OK)');
  const foundSub = adminSubsRes.data.subscriptions.find((s) => s.id === purchasedSubId);
  assert(Boolean(foundSub), 'Admin panel finds newly created student subscription in MongoDB');
  assert(foundSub.status === 'active', 'Admin sees subscription status as "active"');

  // Admin verifies payment transaction
  const adminPaymentsRes = await request(API_BASE + '/admin/premium/payments?limit=100', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(adminPaymentsRes.status === 200, 'Admin fetches payments (200 OK)');
  const foundPayment = adminPaymentsRes.data.payments.find((p) => p.orderId === order.orderId);
  assert(Boolean(foundPayment), 'Admin panel finds student payment transaction in MongoDB');
  assert(foundPayment.status === 'success', 'Admin sees payment status as "success"');
  assert(foundPayment.amount === 199900, 'Admin sees exact verified amount: 199900 paise (₹1999)');

  // -------------------------------------------------------------
  // SCENARIO 7: STUDENT PAYMENT FAILS → RECORDED IN ADMIN
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 7: STUDENT PAYMENT FAILS → FAILED TRANSACTION RECORDED IN ADMIN ---');
  const failedOrderRes = await request(API_BASE + '/premium/create-order', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    planId: 'plan_basic'
  });
  assert(failedOrderRes.status === 200, 'Order created for decline simulation');
  const failedOrder = failedOrderRes.data.order || failedOrderRes.data;

  const failedVerifyRes = await request(API_BASE + '/premium/verify-payment', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + studentToken }
  }, {
    orderId: failedOrder.orderId,
    paymentId: failedOrder.paymentId,
    simulatedResult: 'failed',
    paymentMethod: 'upi'
  });
  assert(failedVerifyRes.status === 400, 'Failed payment returns 400 Bad Request');
  assert(failedVerifyRes.data.status === 'failed', 'Payment status is marked as "failed"');

  // Admin inspects payments list
  const adminCheckFailedRes = await request(API_BASE + '/admin/premium/payments?status=failed&limit=50', {
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(adminCheckFailedRes.status === 200, 'Admin queries failed payments');
  const foundFailedPayment = adminCheckFailedRes.data.payments.find((p) => p.orderId === failedOrder.orderId);
  assert(Boolean(foundFailedPayment), 'Admin panel sees failed transaction record');
  assert(foundFailedPayment.status === 'failed', 'Transaction status is "failed"');

  // -------------------------------------------------------------
  // SCENARIO 8: ADMIN CREATES & EDITS PLAN → STUDENT SEES IMMEDIATELY
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 8: ADMIN MANAGES PLANS → STUDENT PLANS DYNAMICALLY UPDATED ---');
  const testPlanId = 'plan_e2e_sync_' + Date.now();

  // Admin creates plan
  const createPlanRes = await request(API_BASE + '/admin/premium/plans', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    id: testPlanId,
    name: 'Sync Verification Special Pass',
    description: 'Dynamic synchronized plan testing',
    amount: 149900,
    currency: 'INR',
    durationDays: 90,
    tag: 'DYNAMIC PASS',
    category: 'standard',
    isActive: true,
    features: ['Dynamic Sync 1', 'Dynamic Sync 2']
  });
  assert(createPlanRes.status === 201, 'Admin creates new subscription plan (201 Created)');
  const actualPlanId = createPlanRes.data.plan?.id || testPlanId;

  // Student fetches plans
  const studentPlansAfterCreate = await request(API_BASE + '/premium/plans');
  assert(studentPlansAfterCreate.status === 200, 'Student GET /api/premium/plans succeeds (200)');
  const syncPlanForStudent = studentPlansAfterCreate.data.plans.find((p) => p.id === actualPlanId);
  assert(Boolean(syncPlanForStudent), 'Newly created plan appears dynamically in student plans list');
  assert(syncPlanForStudent.amount === 149900, 'Student sees correct price: 149900 paise (₹1499)');

  // Admin updates plan price and name
  const updatePlanRes = await request(API_BASE + '/admin/premium/plans/' + actualPlanId, {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    name: 'Sync Verification Special Pass (Updated)',
    amount: 129900
  });
  assert(updatePlanRes.status === 200, 'Admin updates plan (200 OK)');

  // Student fetches plans again
  const studentPlansAfterUpdate = await request(API_BASE + '/premium/plans');
  const updatedPlanForStudent = studentPlansAfterUpdate.data.plans.find((p) => p.id === actualPlanId);
  assert(updatedPlanForStudent.name === 'Sync Verification Special Pass (Updated)', 'Student sees updated plan name immediately');
  assert(updatedPlanForStudent.amount === 129900, 'Student sees updated plan price: 129900 paise (₹1299)');

  // Clean up temporary synchronization test plan so database remains clean
  const deleteSyncPlanRes = await request(API_BASE + '/admin/premium/plans/' + actualPlanId, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + adminToken }
  });
  assert(deleteSyncPlanRes.status === 200, 'Admin can safely delete test plan (200)');

  // -------------------------------------------------------------
  // SCENARIO 9: EXPIRED SUBSCRIPTION → ACCESS TERMINATION ENFORCEMENT
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 9: EXPIRED SUBSCRIPTION → ACCESS RESTRICTION ENFORCED ---');
  // Admin revokes or sets purchased subscription to expired
  const expireSubRes = await request(API_BASE + '/admin/premium/subscriptions/' + purchasedSubId, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adminToken }
  }, {
    action: 'revoke',
    notes: 'Simulate end of subscription validity'
  });
  assert(expireSubRes.status === 200, 'Subscription terminated (200 OK)');

  // Student calls /verify-feature-access
  const studentFeatureAfterExpiry = await request(API_BASE + '/premium/verify-feature-access', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentFeatureAfterExpiry.status === 403, 'requirePremium blocks access for expired/revoked subscription (403)');
  assert(studentFeatureAfterExpiry.data.code === 'PREMIUM_REQUIRED', 'Error code is PREMIUM_REQUIRED');

  // Student checks /api/me
  const studentMeAfterExpiry = await request(API_BASE + '/me', {
    headers: { Authorization: 'Bearer ' + studentToken }
  });
  assert(studentMeAfterExpiry.data.user?.subscriptionTier === 'free', 'Student tier in /api/me is "free"');

  console.log('\n========================================================================');
  console.log('🎉 ALL 9 TWO-WAY SYNCHRONIZATION SCENARIOS VERIFIED SUCCESSFULLY!');
  console.log('========================================================================\n');
}

runSyncTests().catch((err) => {
  console.error('\n❌ SYNCHRONIZATION TEST FAILED:', err);
  process.exit(1);
});
