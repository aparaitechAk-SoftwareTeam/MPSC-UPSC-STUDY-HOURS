const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema(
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
    paymentId: {
      type: String,
      trim: true,
      default: ''
    },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'active', 'cancellation_scheduled', 'cancelled', 'expired', 'suspended', 'revoked'],
      default: 'active',
      index: true
    },
    startDate: {
      type: Date,
      required: true,
      default: Date.now
    },
    expiryDate: {
      type: Date,
      required: true,
      index: true
    },
    autoRenew: {
      type: Boolean,
      default: false
    },
    grantedBy: {
      type: String,
      enum: ['payment', 'admin', 'mock', 'complimentary', 'webhook'],
      default: 'payment'
    },
    notes: {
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

subscriptionSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.models.Subscription || mongoose.model('Subscription', subscriptionSchema);
