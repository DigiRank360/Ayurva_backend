const express = require('express');
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/authMiddleware');
const { requireAffiliateRoles } = require('../middleware/affiliateAuthorization');
const { uploadLimiter } = require('../middleware/rateLimitMiddleware');
const AffiliateVideo = require('../models/AffiliateVideo');
const AffiliateVideoCampaign = require('../models/AffiliateVideoCampaign');
const service = require('../services/affiliateVideoService');
const mongoose = require('mongoose');

const router = express.Router();
router.use(['/affiliate-videos', '/affiliate-video-campaigns'], protect, requireAffiliateRoles('affiliate_manager', 'super_admin'));

router.post('/affiliate-videos/upload-signature', uploadLimiter, asyncHandler(async (req, res) => {
    res.json(service.issueUploadSignature(req.user._id));
}));
router.post('/affiliate-videos', uploadLimiter, asyncHandler(async (req, res) => {
    res.status(201).json(await service.createVideo(req.body, req.user._id, req));
}));
router.get('/affiliate-videos', asyncHandler(async (req, res) => {
    res.json(await AffiliateVideo.find().sort({ createdAt: -1 }).lean());
}));
router.get('/affiliate-videos/:id', asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid record ID.' });
    const video = await AffiliateVideo.findById(req.params.id).lean();
    if (!video) return res.status(404).json({ message: 'Video not found.' });
    res.json(video);
}));
router.put('/affiliate-videos/:id', asyncHandler(async (req, res) => {
    res.json(await service.updateVideo(req.params.id, req.body, req.user._id, req));
}));
router.delete('/affiliate-videos/:id', asyncHandler(async (req, res) => {
    res.json(await service.updateVideo(req.params.id, req.body, req.user._id, req, true));
}));
router.get('/affiliate-video-campaigns', asyncHandler(async (req, res) => {
    res.json(await AffiliateVideoCampaign.find().populate('video', 'title active').sort({ createdAt: -1 }).lean());
}));
router.post('/affiliate-video-campaigns', asyncHandler(async (req, res) => {
    res.status(201).json(await service.saveCampaign(null, req.body, req.user._id, req));
}));
router.put('/affiliate-video-campaigns/:id', asyncHandler(async (req, res) => {
    res.json(await service.saveCampaign(req.params.id, req.body, req.user._id, req));
}));

module.exports = router;
