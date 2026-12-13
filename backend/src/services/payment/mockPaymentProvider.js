const crypto = require('crypto');

/**
 * Development & Testing Mock Payment Provider
 * Simulates a payment gateway without connecting to external banking APIs.
 * Strictly blocked in production environments.
 */
class MockPaymentProvider {
  constructor() {
    this.name = 'mock';
  }

  assertEnvironment() {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'SECURITY VIOLATION: Mock payment provider is disabled in production. Real payment provider credentials required.'
      );
    }
  }

  /**
   * Create a simulated payment order
   */
  async createOrder({ plan, user, amount, currency = 'INR' }) {
    this.assertEnvironment();

    const timestamp = Date.now();
    const entropy = crypto.randomBytes(4).toString('hex');
    const orderId = `order_mock_${timestamp}_${entropy}`;

    return {
      success: true,
      provider: 'mock',
      orderId,
      amount, // in paise
      currency,
      keyId: 'mock_key_test_abhyas_tracker',
      notes: {
        planId: plan.id,
        planName: plan.name,
        userId: user.id
      }
    };
  }

  /**
   * Verify simulated payment result
   */
  async verifyPayment({ orderId, paymentId, simulatedResult = 'success', paymentMethod = 'mock_upi' }) {
    this.assertEnvironment();

    const result = String(simulatedResult || 'success').toLowerCase();

    if (result === 'failed') {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId: paymentId || `pay_mock_failed_${Date.now()}`,
        failureReason: 'Simulated payment failure (bank declined or insufficient funds)'
      };
    }

    if (result === 'cancelled') {
      return {
        success: false,
        status: 'cancelled',
        orderId,
        paymentId: paymentId || `pay_mock_cancelled_${Date.now()}`,
        failureReason: 'User cancelled simulated payment modal'
      };
    }

    if (result === 'expired') {
      return {
        success: false,
        status: 'expired',
        orderId,
        paymentId: paymentId || `pay_mock_expired_${Date.now()}`,
        failureReason: 'Payment session timed out (QR code or OTP timeout)'
      };
    }

    if (result === 'pending') {
      return {
        success: false,
        status: 'pending',
        orderId,
        paymentId: paymentId || `pay_mock_pending_${Date.now()}`,
        failureReason: 'Payment is pending bank confirmation'
      };
    }

    // Default to success
    const finalPaymentId = paymentId || `pay_mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const mockSignature = crypto
      .createHmac('sha256', 'mock_secret_key_12345')
      .update(`${orderId}|${finalPaymentId}`)
      .digest('hex');

    return {
      success: true,
      status: 'success',
      orderId,
      paymentId: finalPaymentId,
      signature: mockSignature,
      paymentMethod: paymentMethod || 'mock_upi'
    };
  }

  /**
   * Refund a simulated payment
   */
  async refundPayment({ paymentId, amount, notes = {} }) {
    this.assertEnvironment();
    const refundId = `rfnd_mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    return {
      success: true,
      refundId,
      paymentId,
      amount,
      status: 'processed',
      notes
    };
  }

  /**
   * Verify mock webhook signature
   */
  verifyWebhookSignature(rawBody, signature, secret = 'mock_webhook_secret_12345') {
    if (!signature) return false;
    const bodyStr = typeof rawBody === 'string' ? rawBody : (rawBody ? rawBody.toString('utf8') : '');
    const expected = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
    } catch {
      return signature === expected;
    }
  }
}

module.exports = new MockPaymentProvider();
