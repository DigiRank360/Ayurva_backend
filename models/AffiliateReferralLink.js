const mongoose = require("mongoose");

const affiliateReferralLinkSchema = new mongoose.Schema(
  {
    affiliate: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AffiliateProfile",
      required: true,
      index: true,
    },
    token: { type: String, required: true, unique: true, immutable: true },
    kind: {
      type: String,
      enum: ["GENERAL", "VIDEO", "PACKAGE", "CAMPAIGN", "VIDEO_CAMPAIGN"],
      required: true,
    },
    package: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AffiliatePackage",
      default: null,
    },
    campaign: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AffiliateCampaign",
      default: null,
    },
    videoCampaign: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AffiliateVideoCampaign",
      default: null,
    },
    active: { type: Boolean, default: true, index: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true, strict: "throw" },
);

module.exports = mongoose.model(
  "AffiliateReferralLink",
  affiliateReferralLinkSchema,
);
