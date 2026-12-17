const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    role: {
      type: String,
      required: true,
      enum: ['student', 'admin'],
      default: 'student'
    },
    passwordHash: {
      type: String,
      required: true
    },
    emailVerified: {
      type: Boolean,
      default: true
    },
    gender: {
      type: String,
      trim: true,
      default: 'girl'
    },
    examTarget: {
      type: String,
      trim: true,
      default: 'MPSC / UPSC'
    },
    preferredSubjects: {
      type: String,
      trim: true,
      default: 'Polity, History'
    },
    subscriptionTier: {
      type: String,
      trim: true,
      default: 'free'
    },
    subscriptionPlan: {
      type: String,
      trim: true,
      default: ''
    },
    subscriptionExpiresAt: {
      type: String,
      trim: true,
      default: ''
    },
    dailyGoalMinutes: {
      type: Number,
      default: 480,
      min: 0,
      max: 1440
    },
    studyTargetHistory: {
      type: [
        {
          _id: false,
          targetMinutes: { type: Number, required: true, min: 0, max: 1440 },
          effectiveFrom: { type: String, required: true }
        }
      ],
      default: []
    },
    ticketsCreatedCount: {
      type: Number,
      default: 0,
      min: 0
    },
    analyticsTestAttemptsUsed: {
      type: Number,
      default: 0,
      min: 0
    }
  },
  {
    timestamps: false,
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

userSchema.methods.toPublicJSON = function () {
  const obj = this.toJSON();
  delete obj.passwordHash;
  return obj;
};

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
