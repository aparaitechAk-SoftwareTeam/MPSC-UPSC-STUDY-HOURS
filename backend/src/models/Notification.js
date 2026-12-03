const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    userId: {
      type: String,
      required: true,
      index: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    message: {
      type: String,
      required: true,
      trim: true
    },
    readBy: {
      type: [String],
      default: []
    },
    announcementType: {
      type: String,
      enum: ['announcement', 'offer'],
      default: 'announcement'
    },
    offerTitle: {
      type: String,
      trim: true,
      default: ''
    },
    offerDescription: {
      type: String,
      trim: true,
      default: ''
    },
    offerBadge: {
      type: String,
      trim: true,
      default: 'PREMIUM OFFER'
    },
    offerImage: {
      type: String,
      trim: true,
      default: ''
    },
    originalPrice: {
      type: Number,
      default: null
    },
    offerPrice: {
      type: Number,
      default: null
    },
    discount: {
      type: String,
      trim: true,
      default: ''
    },
    courseName: {
      type: String,
      trim: true,
      default: ''
    },
    planId: {
      type: String,
      trim: true,
      default: ''
    },
    validFrom: {
      type: String,
      default: ''
    },
    validUntil: {
      type: String,
      default: ''
    },
    ctaText: {
      type: String,
      trim: true,
      default: 'Subscribe Now'
    },
    ctaLink: {
      type: String,
      trim: true,
      default: 'Premium'
    },
    popupEnabled: {
      type: Boolean,
      default: false
    },
    isActive: {
      type: Boolean,
      default: true
    },
    createdAt: {
      type: String,
      required: true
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

notificationSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
