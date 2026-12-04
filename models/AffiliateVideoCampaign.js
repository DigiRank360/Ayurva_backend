const mongoose = require("mongoose");

const affiliateVideoCampaignSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    video: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AffiliateVideo",
      required: true,
      index: true,
    },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    rewardAmount: { type: mongoose.Schema.Types.Decimal128, required: true },
    minimumCompletionPercent: {
      type: Number,
      min: 1,
      max: 100,
      default: 90,
      required: true,
    },
    maximumEligibleViews: { type: Number, min: 1, required: true },
    budget: { type: mongoose.Schema.Types.Decimal128, required: true },
    committedEligibleViews: { type: Number, min: 0, default: 0 },
    committedBudgetMinor: { type: Number, min: 0, default: 0 },
    status: {
      type: String,
      enum: ["ACTIVE", "INACTIVE"],
      default: "INACTIVE",
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    changeReason: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 500,
    },
  },
  { timestamps: true, strict: "throw" },
);

module.exports = mongoose.model(
  "AffiliateVideoCampaign",
  affiliateVideoCampaignSchema,
);
