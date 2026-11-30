const asyncHandler = require('express-async-handler');
const AffiliateProfile = require('../models/AffiliateProfile');
const AffiliateReferralLink = require('../models/AffiliateReferralLink');
const paymentService = require('../services/retailPaymentService');
const affiliateService = require('../services/affiliateService');

const createPaymentOrder = asyncHandler(async (req, res) => {
    const paymentOrder = await paymentService.createPaymentOrder(req.user._id, req.body.orderId);
    res.json(paymentOrder);
});

const verifyPayment = asyncHandler(async (req, res) => {
    const result = await paymentService.verifyPaymentForOrder(req.user._id, req.body);
    const profile = await AffiliateProfile.findOne({ user: req.user._id }).select('_id status');
    let referralLink = null;

    if (profile?.status === 'ACTIVE') {
        referralLink = await AffiliateReferralLink.findOne({
            affiliate: profile._id,
            kind: 'GENERAL',
            active: true,
        }).lean();
        if (!referralLink) {
            referralLink = await affiliateService.createReferralLink(req.user._id, { kind: 'GENERAL' }, req);
        }
    }

    res.json({ ...result, referralLink });
});

module.exports = { createPaymentOrder, verifyPayment };
