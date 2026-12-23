const mongoose = require('mongoose');

const deepZenUsageSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    date: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    usedCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    sessionIds: {
      type: [String],
      default: []
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret.id || ret._id?.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

deepZenUsageSchema.index({ userId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('DeepZenUsage', deepZenUsageSchema);
