const mongoose = require('mongoose');

const premiumPlanSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      trim: true,
      default: ''
    },
    amount: {
      type: Number,
      required: true,
      min: 0 // In paise (e.g., 99900 paise = 999 INR)
    },
    currency: {
      type: String,
      trim: true,
      default: 'INR'
    },
    durationDays: {
      type: Number,
      required: true,
      min: 1
    },
    features: {
      type: [String],
      default: []
    },
    tag: {
      type: String,
      trim: true,
      default: '' // e.g. '★ BEST VALUE – SAVE 75%'
    },
    category: {
      type: String,
      enum: ['basic', 'standard', 'premium', 'custom'],
      default: 'premium'
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    createdAt: {
      type: Date,
      default: Date.now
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

module.exports = mongoose.models.PremiumPlan || mongoose.model('PremiumPlan', premiumPlanSchema);
