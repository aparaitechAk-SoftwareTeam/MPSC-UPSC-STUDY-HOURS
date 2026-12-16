const mongoose = require('mongoose');

const topicProgressSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: null,
      trim: true
    },
    userId: {
      type: String,
      required: true,
      index: true
    },
    topicId: {
      type: String,
      required: true,
      trim: true
    },
    subjectId: {
      type: String,
      default: null
    },
    status: {
      type: String,
      enum: ['Not Started', 'In Progress', 'Completed', 'To Revise'],
      default: 'Not Started',
      required: true
    },
    targetDate: {
      type: String,
      default: null
    },
    timeSpentMinutes: {
      type: Number,
      default: 0,
      min: 0
    },
    revisionCount: {
      type: Number,
      default: 0,
      min: 0
    },
    completionPercentage: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    },
    updatedAt: {
      type: String,
      default: null
    }
  },
  {
    collection: 'topicProgress',
    timestamps: false,
    versionKey: false
  }
);

topicProgressSchema.index(
  { userId: 1, topicId: 1 },
  { unique: true }
);

module.exports =
  mongoose.models.TopicProgress ||
  mongoose.model('TopicProgress', topicProgressSchema);
