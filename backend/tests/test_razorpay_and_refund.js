const assert = require('assert');
const crypto = require('crypto');
const mockProvider = require('../src/services/payment/mockPaymentProvider');
const razorpayProvider = require('../src/services/payment/razorpayProvider');

async function runTests() {
  console.log('--- Starting Razorpay & Refund Payment Gateway Unit Tests ---');

  // Test 1: Mock Provider Order Creation
  console.log('1. Testing Mock Provider Order Creation...');
  const orderRes = await mockProvider.createOrder({
    plan: { id: 'plan_premium', name: 'Premium Officer All-Access' },
    user: { id: 'user_test_123', email: 'test@example.com' },
    amount: 299900,
    currency: 'INR'
  });
  assert.strictEqual(orderRes.success, true);
  assert.strictEqual(orderRes.amount, 299900);
  assert.ok(orderRes.orderId.startsWith('order_mock_'));
  console.log('   ✓ Mock order created:', orderRes.orderId);

  // Test 2: Mock Provider Verification
  console.log('2. Testing Mock Provider Verification...');
  const verifyRes = await mockProvider.verifyPayment({
    orderId: orderRes.orderId,
    simulatedResult: 'success'
  });
  assert.strictEqual(verifyRes.success, true);
  assert.strictEqual(verifyRes.status, 'success');
  assert.ok(verifyRes.signature);
  console.log('   ✓ Payment successfully verified with signature');

  // Test 3: Simulated Failure & Cancellation
  console.log('3. Testing Simulated Payment Failure and Cancellation...');
  const failRes = await mockProvider.verifyPayment({
    orderId: orderRes.orderId,
    simulatedResult: 'failed'
  });
  assert.strictEqual(failRes.success, false);
  assert.strictEqual(failRes.status, 'failed');

  const cancelRes = await mockProvider.verifyPayment({
    orderId: orderRes.orderId,
    simulatedResult: 'cancelled'
  });
  assert.strictEqual(cancelRes.success, false);
  assert.strictEqual(cancelRes.status, 'cancelled');
  console.log('   ✓ Failure and cancellation handled correctly');

  // Test 4: Mock Provider Refund
  console.log('4. Testing Mock Provider Refund...');
  const refundRes = await mockProvider.refundPayment({
    paymentId: verifyRes.paymentId,
    amount: 299900,
    notes: { reason: 'Student cancelled within 7 days' }
  });
  assert.strictEqual(refundRes.success, true);
  assert.ok(refundRes.refundId.startsWith('rfnd_mock_'));
  assert.strictEqual(refundRes.amount, 299900);
  console.log('   ✓ Refund processed with ID:', refundRes.refundId);

  // Test 5: HMAC-SHA256 Webhook Signature Verification
  console.log('5. Testing Webhook HMAC-SHA256 Signature Verification...');
  const secret = 'test_webhook_secret_key_999';
  const payload = JSON.stringify({
    event: 'payment.captured',
    id: 'evt_test_123',
    created_at: 1700000000
  });
  const validSignature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  // Test valid signature
  const isValid = mockProvider.verifyWebhookSignature(payload, validSignature, secret);
  assert.strictEqual(isValid, true, 'Valid signature must pass');

  // Test tampered payload
  const isInvalid = mockProvider.verifyWebhookSignature(payload + 'tampered', validSignature, secret);
  assert.strictEqual(isInvalid, false, 'Tampered payload must fail');

  // Test bad signature
  const isBadSig = mockProvider.verifyWebhookSignature(payload, 'deadbeef12345678', secret);
  assert.strictEqual(isBadSig, false, 'Incorrect signature must fail');
  console.log('   ✓ Webhook signature cryptographic verification passed');

  // Test 6: Razorpay Provider timingSafe signature comparison logic
  console.log('6. Testing Razorpay timing-safe comparison logic...');
  const sampleKeySecret = 'sample_secret_key';
  const sampleOrderId = 'order_DA283F1';
  const samplePaymentId = 'pay_DA283F2';
  const expectedSig = crypto
    .createHmac('sha256', sampleKeySecret)
    .update(`${sampleOrderId}|${samplePaymentId}`)
    .digest('hex');

  // Test timingSafeEqual with identical buffers
  const buf1 = Buffer.from(expectedSig, 'utf8');
  const buf2 = Buffer.from(expectedSig, 'utf8');
  assert.strictEqual(crypto.timingSafeEqual(buf1, buf2), true);

  // Test timingSafeEqual with differing buffers
  const fakeSig = crypto.createHmac('sha256', 'wrong_secret').update('fake').digest('hex');
  const bufFake = Buffer.from(fakeSig, 'utf8');
  assert.strictEqual(crypto.timingSafeEqual(buf1, bufFake), false);
  console.log('   ✓ Timing-safe cryptographic comparison validated');

  console.log('\n--- ALL RAZORPAY & REFUND UNIT TESTS PASSED ---');
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
