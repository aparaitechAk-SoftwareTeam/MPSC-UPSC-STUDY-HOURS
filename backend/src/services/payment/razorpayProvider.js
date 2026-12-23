const crypto = require('crypto');
const RazorpaySDK = require('razorpay');

/**
 * Razorpay Payment Provider
 * Connects to live Razorpay API for Orders, Signature Verification, Webhooks, and Refunds.
 */
class RazorpayProvider {
  constructor() {
    this.name = 'razorpay';
    this._instance = null;
    this._cachedKeyId = '';
    this._cachedKeySecret = '';
  }

  _cleanEnvValue(val) {
    let cleaned = String(val || '').trim();
    if (
      cleaned.length >= 2 &&
      ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'")))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
  }

  getCredentials() {
    const keyId = this._cleanEnvValue(process.env.RAZORPAY_KEY_ID);
    const keySecret = this._cleanEnvValue(process.env.RAZORPAY_KEY_SECRET);

    if (!keyId || !keySecret) {
      const err = new Error(
        'Razorpay credentials missing. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
      );
      err.statusCode = 503;
      err.code = 'RAZORPAY_CONFIG_MISSING';
      throw err;
    }

    if (!keyId.startsWith('rzp_test_') && !keyId.startsWith('rzp_live_')) {
      const err = new Error(
        'Invalid RAZORPAY_KEY_ID format. Expected a key starting with rzp_test_ or rzp_live_.'
      );
      err.statusCode = 503;
      err.code = 'RAZORPAY_INVALID_KEY_FORMAT';
      throw err;
    }

    return { keyId, keySecret };
  }

  getInstance() {
    const { keyId, keySecret } = this.getCredentials();
    if (
      !this._instance ||
      this._cachedKeyId !== keyId ||
      this._cachedKeySecret !== keySecret
    ) {
      this._instance = new RazorpaySDK({
        key_id: keyId,
        key_secret: keySecret
      });
      this._cachedKeyId = keyId;
      this._cachedKeySecret = keySecret;
    }
    return this._instance;
  }

  /**
   * Create an order in Razorpay
   */
  async createOrder({ plan, user, amount, currency = 'INR' }) {
    const { keyId } = this.getCredentials();
    const instance = this.getInstance();

    const amountPaise = Math.round(Number(amount));
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      const err = new Error('Invalid payment order amount. Expected a positive amount in paise.');
      err.statusCode = 400;
      throw err;
    }

    const normalizedCurrency = String(currency || 'INR').trim().toUpperCase();
    const receipt = `rcpt_${Date.now()}_${user.id ? String(user.id).slice(-6) : 'guest'}`;
    const options = {
      amount: amountPaise, // Amount in paise
      currency: normalizedCurrency,
      receipt,
      notes: {
        userId: String(user.id || ''),
        userEmail: String(user.email || ''),
        planId: String(plan.id || ''),
        planName: String(plan.name || '')
      }
    };

    let order;
    try {
      order = await instance.orders.create(options);
    } catch (err) {
      const rzpDesc = err?.error?.description || err?.message || 'Razorpay order creation failed';
      const isAuthFailure =
        err?.statusCode === 401 ||
        /authentication failed/i.test(String(rzpDesc));
      const mode = keyId.startsWith('rzp_live_') ? 'live' : 'test';
      const wrapped = new Error(
        isAuthFailure
          ? `Razorpay authentication failed for ${mode} mode key. Verify that RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET match and are active in the Razorpay Dashboard.`
          : `Razorpay error: ${rzpDesc}`
      );
      wrapped.statusCode = isAuthFailure ? 502 : (err?.statusCode || 502);
      if (isAuthFailure) {
        wrapped.code = 'RAZORPAY_AUTH_FAILED';
      }
      throw wrapped;
    }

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
   * Verify Razorpay payment signature and confirm captured payment.
   */
  async verifyPayment({ orderId, paymentId, signature, expectedAmount, expectedCurrency }) {
    const { keySecret } = this.getCredentials();

    if (
      typeof orderId !== 'string' ||
      typeof paymentId !== 'string' ||
      typeof signature !== 'string' ||
      !orderId.trim() ||
      !paymentId.trim() ||
      !signature.trim()
    ) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Missing Razorpay payment verification details'
      };
    }

    const cleanSignature = signature.trim();
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    let isValid = false;
    if (/^[0-9a-fA-F]{64}$/.test(cleanSignature)) {
      const expectedBuffer = Buffer.from(expectedSignature, 'hex');
      const receivedBuffer = Buffer.from(cleanSignature, 'hex');
      isValid =
        expectedBuffer.length === receivedBuffer.length &&
        crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
    }

    if (!isValid) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Invalid Razorpay payment signature'
      };
    }

    // Confirm payment directly with Razorpay.
    // Never treat an API fetch failure as a successful payment.
    let paymentDetails;

    try {
      const instance = this.getInstance();
      paymentDetails = await instance.payments.fetch(paymentId);
    } catch (error) {
      console.error('[Razorpay] Payment verification API failed:', error.message);
      throw new Error('Unable to verify payment with Razorpay. Please retry.');
    }

    if (!paymentDetails || paymentDetails.order_id !== orderId) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Payment does not belong to the requested order'
      };
    }

    if (
      expectedAmount !== undefined &&
      expectedAmount !== null &&
      Number(paymentDetails.amount) !== Number(expectedAmount)
    ) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Payment amount does not match order amount'
      };
    }

    if (
      expectedCurrency &&
      paymentDetails.currency &&
      String(paymentDetails.currency).toUpperCase() !== String(expectedCurrency).toUpperCase()
    ) {
      return {
        success: false,
        status: 'failed',
        orderId,
        paymentId,
        failureReason: 'Payment currency does not match order currency'
      };
    }

    if (
      paymentDetails.status !== 'captured' ||
      paymentDetails.captured !== true
    ) {
      return {
        success: false,
        status: paymentDetails.status || 'failed',
        orderId,
        paymentId,
        failureReason: 'Payment has not been captured by Razorpay'
      };
    }

    return {
      success: true,
      status: 'success',
      orderId,
      paymentId,
      signature: cleanSignature,
      paymentMethod: paymentDetails.method || 'razorpay',
      paymentDetails
    };
  }


  /**
   * Verify Webhook Signature using raw request body
   */
  verifyWebhookSignature(rawBody, signature) {
    const webhookSecret = this._cleanEnvValue(process.env.RAZORPAY_WEBHOOK_SECRET);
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
