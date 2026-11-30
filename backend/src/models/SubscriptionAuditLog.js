const mongoose = require('mongoose');

const subscriptionAuditLogSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    subscriptionId: {
      type: String,
      trim: true,
      default: '',
      index: true
    },
    userId: {
      type: String,
      trim: true,
      default: '',
      index: true
    },
    userEmail: {
      type: String,
      trim: true,
      default: ''
    },
    adminId: {
      type: String,
      required: true,
      index: true
    },
    adminEmail: {
      type: String,
      required: true
    },
    action: {
      type: String,
      required: true,
      enum: [
        'grant_complimentary',
        'extend',
        'suspend',
        'reactivate',
        'revoke',
        'refund',
        'cancel',
        'cancel_scheduled',
        'plan_create',
        'plan_update',
        'plan_delete'
      ]
    },
    reason: {
      type: String,
      trim: true,
      default: ''
    },
    previousStatus: {
      type: String,
      default: ''
    },
    newStatus: {
      type: String,
      default: ''
    },
    previousExpiry: {
      type: Date,
      default: null
    },
    newExpiry: {
      type: Date,
      default: null
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    createdAt: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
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

subscriptionAuditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.models.SubscriptionAuditLog || mongoose.model('SubscriptionAuditLog', subscriptionAuditLogSchema);
