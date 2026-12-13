const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    userId: {
      type: String,
      required: true,
      index: true
    },
    userEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: ''
    },
    userName: {
      type: String,
      trim: true,
      default: ''
    },
    planId: {
      type: String,
      required: true,
      index: true
    },
    planName: {
      type: String,
      trim: true,
      default: ''
    },
    orderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    paymentId: {
      type: String,
      trim: true,
      default: ''
    },
    amount: {
      type: Number,
      required: true,
      min: 0 // In paise
    },
    currency: {
      type: String,
      trim: true,
      default: 'INR'
    },
    paymentMethod: {
      type: String,
      default: 'upi'
    },
    status: {
      type: String,
      required: true,
      enum: ['created', 'pending', 'success', 'failed', 'cancelled', 'refunded', 'expired', 'partially_refunded'],
      default: 'created',
      index: true
    },
    provider: {
      type: String,
      enum: ['mock', 'razorpay'],
      default: 'mock'
    },
    failureReason: {
      type: String,
      trim: true,
      default: ''
    },
    refundId: {
      type: String,
      trim: true,
      default: ''
    },
    refundAmount: {
      type: Number,
      default: 0
    },
    refundReason: {
      type: String,
      trim: true,
      default: ''
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    createdAt: {
      type: Date,
      default: Date.now,
      index: true
    },
    updatedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret.id || ret._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    },
    toObject: {
      transform: (doc, ret) => {
        ret.id = ret.id || ret._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

paymentSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
