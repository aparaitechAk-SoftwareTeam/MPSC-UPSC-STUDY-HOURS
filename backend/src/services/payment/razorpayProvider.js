const crypto = require('crypto');
const RazorpaySDK = require('razorpay');

/**
 * Razorpay Payment Provider
 * Connects to live Razorpay API for Orders, Signature Verification, Webhooks, and Refunds.
 */
class RazorpayProvider {
  constructor() {
    this.name = 'razorpay';
  }

  getCredentials() {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      throw new Error(
        'Razorpay credentials missing. Please configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env'
      );
    }

    return { keyId, keySecret };
  }

  getInstance() {
    const { keyId, keySecret } = this.getCredentials();
    return new RazorpaySDK({
      key_id: keyId,
      key_secret: keySecret
    });
  }

  /**
   * Create an order in Razorpay
   */
  async createOrder({ plan, user, amount, currency = 'INR' }) {
    const { keyId } = this.getCredentials();
    const instance = this.getInstance();

    const receipt = `rcpt_${Date.now()}_${user.id ? String(user.id).slice(-6) : 'guest'}`;
    const options = {
      amount: Math.round(amount), // Amount in paise
      currency,
      receipt,
      notes: {
        userId: String(user.id || ''),
        userEmail: String(user.email || ''),
        planId: String(plan.id || ''),
        planName: String(plan.name || '')
      }
    };

    const order = await instance.orders.create(options);

    return {
      success: true,
      provider: 'razorpay',
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId,
      receipt
    };
  }

  /**
   * Verify Razorpay payment signature
   */
  async verifyPayment({ orderId, paymentId, signature }) {
    const { keySecret } = this.getCredentials();

    if (!signature) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Missing Razorpay cryptographic signature'
      };
    }

    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    // Secure timing-safe signature comparison
    let isValid = false;
    try {
      isValid = crypto.timingSafeEqual(
        Buffer.from(expectedSignature, 'utf8'),
        Buffer.from(signature, 'utf8')
      );
    } catch {
      isValid = false;
    }

    if (!isValid) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Invalid payment signature. Verification failed.'
      };
    }

    // Optional verification against Razorpay API
    let paymentDetails = null;
    try {
      const instance = this.getInstance();
      paymentDetails = await instance.payments.fetch(paymentId);
    } catch (apiErr) {
      console.warn('[Razorpay] Payment fetch notice:', apiErr.message);
    }

    return {
      success: true,
      status: 'success',
      orderId,
      paymentId,
      signature,
      paymentMethod: paymentDetails?.method || 'razorpay',
      paymentDetails
    };
  }

  /**
   * Verify Webhook Signature using raw request body
   */
  verifyWebhookSignature(rawBody, signature) {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured in backend/.env');
    }
    if (!signature) return false;

    const payload = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : typeof rawBody === 'string'
      ? rawBody
      : JSON.stringify(rawBody);

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(payload)
      .digest('hex');

    try {
      return crypto.timingSafeEqual(
        Buffer.from(expectedSignature, 'utf8'),
        Buffer.from(signature, 'utf8')
      );
    } catch {
      return false;
    }
  }

  /**
   * Refund a captured payment
   */
  async refundPayment({ paymentId, amount, notes = {} }) {
    const instance = this.getInstance();
    const options = { notes };
    if (amount) {
      options.amount = Math.round(amount); // Amount in paise
    }

    const refund = await instance.payments.refund(paymentId, options);

    return {
      success: true,
      refundId: refund.id,
      amount: refund.amount,
      currency: refund.currency,
      status: refund.status || 'processed',
      paymentId: refund.payment_id
    };
  }

  /**
   * Fetch payment by ID
   */
  async fetchPayment(paymentId) {
    const instance = this.getInstance();
    return await instance.payments.fetch(paymentId);
  }

  /**
   * Fetch order by ID
   */
  async fetchOrder(orderId) {
    const instance = this.getInstance();
    return await instance.orders.fetch(orderId);
  }
}

module.exports = new RazorpayProvider();
