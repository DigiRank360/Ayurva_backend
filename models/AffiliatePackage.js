const mongoose = require("mongoose");

const packageItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: function () { return !this.manualItemId; },
    },
    manualItemId: { type: mongoose.Schema.Types.ObjectId, required: function () { return !this.product; } },
    quantity: { type: Number, required: true, min: 1, max: 100 },
    nameSnapshot: { type: String, required: true, maxlength: 160 },
    unitPriceSnapshot: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
    },
  },
  { _id: false },
);

const affiliatePackageSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, maxlength: 40, match: /^[A-Z0-9]+(?:[-_][A-Z0-9]+)*$/ },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    version: { type: Number, required: true, min: 1 },
    active: { type: Boolean, default: false, index: true },
    effectiveFrom: { type: Date, required: true, default: Date.now },
    effectiveTo: { type: Date, default: null },
    durationMonths: { type: Number, required: true, min: 1, max: 36 },
    mrp: { type: mongoose.Schema.Types.Decimal128, required: true },
    offerPrice: { type: mongoose.Schema.Types.Decimal128, required: true },
    videoReward: { type: mongoose.Schema.Types.Decimal128, required: true },
    dailyReferralCap: { type: Number, required: true, min: 0, max: 1000 },
    rewardWindowDays: { type: Number, required: true, min: 1, max: 3650 },
    doctorSessionsPerMonth: { type: Number, default: 0, min: 0, max: 100 },
    stock: { type: Number, default: null, min: 0 },
    items: { type: [packageItemSchema], default: [] },
    changeReason: { type: String, required: true, maxlength: 500 },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true, strict: "throw" },
);

module.exports = mongoose.model("AffiliatePackage", affiliatePackageSchema);
