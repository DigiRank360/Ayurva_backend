const mongoose = require("mongoose");

const affiliateVideoSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    publicId: { type: String, required: true, immutable: true },
    secureUrl: { type: String, required: true, immutable: true },
    thumbnailUrl: { type: String, required: true, immutable: true },
    durationSeconds: {
      type: Number,
      required: true,
      min: 0.01,
      max: 3600,
      immutable: true,
    },
    bytes: {
      type: Number,
      required: true,
      min: 1,
      max: 500 * 1024 * 1024,
      immutable: true,
    },
    format: {
      type: String,
      required: true,
      enum: ["mp4", "mov", "webm"],
      immutable: true,
    },
    active: { type: Boolean, default: true, index: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
  },
  { timestamps: true, strict: "throw" },
);

module.exports = mongoose.model("AffiliateVideo", affiliateVideoSchema);
