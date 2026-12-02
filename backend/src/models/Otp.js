const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    userId: {
      type: String,
      default: ''
    },
    otpHash: {
      type: String,
      default: null
    },
    type: {
      type: String,
      default: 'signup'
    },
    method: {
      type: String,
      default: 'email'
    },
    expiresAt: {
      type: Number,
      required: true
    },
    attempts: {
      type: Number,
      default: 0
    },
    verified: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: false,
    toJSON: {
      transform: (doc, ret) => {
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

module.exports = mongoose.models.Otp || mongoose.model('Otp', otpSchema);
