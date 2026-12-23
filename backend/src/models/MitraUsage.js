const mongoose = require('mongoose');

const mitraUsageSchema = new mongoose.Schema(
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
    messageCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    wordsGenerated: {
      type: Number,
      required: true,
      default: 0,
      min: 0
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
        ret.id = ret.id || ret._id?.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

mitraUsageSchema.index({ userId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('MitraUsage', mitraUsageSchema);
