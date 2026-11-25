const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { cloudinary } = require('../config/cloudinary');
const AffiliateVideo = require('../models/AffiliateVideo');
const AffiliateVideoCampaign = require('../models/AffiliateVideoCampaign');
const AffiliateReferralLink = require('../models/AffiliateReferralLink');
const AffiliateProfile = require('../models/AffiliateProfile');
const AffiliateRewardWindow = require('../models/AffiliateRewardWindow');
const { writeAudit } = require('./affiliateAuditService');
const { assertAffiliateFeatureEnabled } = require('./affiliateConfigService');
const { toMinorUnits, fromMinorUnits } = require('../utils/affiliateMoney');

const FOLDER = 'ayurvapro/affiliate-videos';
const MAX_BYTES = 500 * 1024 * 1024;
const MAX_DURATION = 3600;
const FORMATS = ['mp4', 'mov', 'webm'];
const TICKET_SECONDS = 3600;

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function cloudinaryConfig() {
    const config = cloudinary.config();
    if (!config.cloud_name || !config.api_key || !config.api_secret || !process.env.JWT_SECRET) {
        fail('Cloudinary video uploads are not configured.', 503);
    }
    return config;
}

function validateId(id) {
    if (!mongoose.isValidObjectId(id)) fail('Invalid record ID.');
}

function validateReason(reason) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
        fail('A change reason of 5 to 500 characters is required.');
    }
    return reason.trim();
}

function validateTitle(title) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
        fail('A video title of up to 120 characters is required.');
    }
    return title.trim();
}

function issueUploadSignature(actor) {
    const config = cloudinaryConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const params = {
        public_id: `${FOLDER}/${crypto.randomUUID()}`,
        timestamp,
        overwrite: false,
        unique_filename: false,
        allowed_formats: FORMATS.join(','),
    };
    const ticket = jwt.sign({ purpose: 'affiliate-video-upload', sub: String(actor), publicId: params.public_id, issuedAt: timestamp },
        process.env.JWT_SECRET, { expiresIn: TICKET_SECONDS });
    return {
        cloudName: config.cloud_name,
        apiKey: config.api_key,
        params,
        signature: cloudinary.utils.api_sign_request(params, config.api_secret),
        uploadTicket: ticket,
        expiresInSeconds: TICKET_SECONDS,
        maxBytes: MAX_BYTES,
        allowedFormats: FORMATS,
    };
}

async function createVideo(input, actor, req) {
    const title = validateTitle(input.title);
    const reason = validateReason(input.changeReason);
    cloudinaryConfig();
    let ticket;
    try {
        ticket = jwt.verify(input.uploadTicket, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
        if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) fail('Upload ticket is invalid or expired.', 401);
        throw error;
    }
    if (ticket.purpose !== 'affiliate-video-upload' || ticket.sub !== String(actor)
        || typeof ticket.publicId !== 'string' || !ticket.publicId.startsWith(`${FOLDER}/`)
        || !Number.isInteger(ticket.issuedAt)) fail('Upload ticket is invalid.', 401);
    if (await AffiliateVideo.exists({ publicId: ticket.publicId })) fail('This video has already been registered.', 409);

    let asset;
    try {
        asset = await cloudinary.api.resource(ticket.publicId, { resource_type: 'video', type: 'upload', media_metadata: true });
    } catch (error) {
        if (error.http_code === 404) fail('Uploaded video was not found on Cloudinary.', 400);
        console.error('AFFILIATE_VIDEO_CLOUDINARY_LOOKUP_ERROR:', error.message);
        fail('Unable to verify the uploaded video with Cloudinary.', 502);
    }
    let url;
    try {
        url = new URL(asset.secure_url);
    } catch {
        fail('Cloudinary returned an invalid video URL.', 502);
    }
    const createdAt = new Date(asset.created_at).getTime();
    if (asset.public_id !== ticket.publicId || asset.resource_type !== 'video' || asset.type !== 'upload'
        || url.protocol !== 'https:' || !Number.isFinite(createdAt) || createdAt < (ticket.issuedAt - 60) * 1000) {
        fail('Cloudinary video verification failed.', 400);
    }
    if (!FORMATS.includes(asset.format)) fail('Video format must be mp4, mov, or webm.');
    if (!Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > MAX_BYTES) fail('Video must be no larger than 500 MiB.');
    const duration = asset.video_duration;
    if (!Number.isFinite(duration) || duration < 0.01 || duration > MAX_DURATION) fail('Video duration must be between 0.01 and 3600 seconds.');

    const thumbnailUrl = cloudinary.url(asset.public_id, {
        resource_type: 'video', type: 'upload', secure: true, format: 'jpg', version: asset.version,
    });
    const video = await AffiliateVideo.create({
        title, publicId: asset.public_id, secureUrl: url.toString(), thumbnailUrl,
        durationSeconds: duration, bytes: asset.bytes, format: asset.format, createdBy: actor,
    });
    await writeAudit({ actor, action: 'AFFILIATE_VIDEO_CREATED', resourceType: 'AffiliateVideo',
        resourceId: video._id, reason, after: { title: video.title, publicId: video.publicId }, req });
    return video;
}

async function updateVideo(id, input, actor, req, deactivate = false) {
    validateId(id);
    const allowed = deactivate ? ['changeReason'] : ['title', 'active', 'changeReason'];
    if (Object.keys(input).some((key) => !allowed.includes(key))) fail('Unsupported video fields.');
    const reason = validateReason(input.changeReason);
    const video = await AffiliateVideo.findById(id);
    if (!video) fail('Video not found.', 404);
    const active = deactivate ? false : input.active;
    if (active !== undefined && typeof active !== 'boolean') fail('Active must be a boolean.');
    if (active === false && await AffiliateVideoCampaign.exists({ video: video._id, status: 'ACTIVE' })) {
        fail('Deactivate this video’s active campaigns first.', 409);
    }
    const before = { title: video.title, active: video.active };
    if (input.title !== undefined) video.title = validateTitle(input.title);
    if (active !== undefined) video.active = active;
    await video.save();
    await writeAudit({ actor, action: 'AFFILIATE_VIDEO_UPDATED', resourceType: 'AffiliateVideo', resourceId: video._id,
        reason, before, after: { title: video.title, active: video.active }, req });
    return video;
}

function money(value, label) {
    let minor;
    try {
        minor = toMinorUnits(value);
    } catch {
        fail(`${label} must be a valid amount with at most two decimal places.`);
    }
    if (!Number.isSafeInteger(minor) || minor <= 0) fail(`${label} must be a positive safe monetary amount.`);
    return minor;
}

async function saveCampaign(id, input, actor, req) {
    const allowed = ['name', 'video', 'startsAt', 'endsAt', 'rewardAmount', 'minimumCompletionPercent',
        'maximumEligibleViews', 'budget', 'status', 'changeReason'];
    if (Object.keys(input).some((key) => !allowed.includes(key))) fail('Unsupported campaign fields.');
    let campaign;
    if (id) {
        validateId(id);
        campaign = await AffiliateVideoCampaign.findById(id);
        if (!campaign) fail('Video campaign not found.', 404);
    }
    const previous = campaign ? campaign.toObject() : null;
    const values = { ...(previous || {}), ...input };
    const reason = validateReason(input.changeReason);
    if (typeof values.name !== 'string' || !values.name.trim() || values.name.trim().length > 120) fail('Campaign name is required and must be at most 120 characters.');
    validateId(values.video);
    const video = await AffiliateVideo.findById(values.video);
    if (!video || !video.active) fail('Select an active video.', 409);
    const startsAt = new Date(values.startsAt);
    const endsAt = new Date(values.endsAt);
    if (!values.startsAt || !values.endsAt || !Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) fail('Campaign dates are invalid.');
    const reward = money(values.rewardAmount, 'Reward amount');
    const budget = money(values.budget, 'Budget');
    if (budget < reward) fail('Budget must cover at least one reward.');
    const committedViews = Number(values.committedEligibleViews || 0);
    const committedBudgetMinor = Number(values.committedBudgetMinor || 0);
    const percent = values.minimumCompletionPercent === undefined ? 90 : Number(values.minimumCompletionPercent);
    const maxViews = Number(values.maximumEligibleViews);
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) fail('Completion percentage must be an integer from 1 to 100.');
    if (!Number.isSafeInteger(maxViews) || maxViews < 1) fail('Maximum eligible views must be a positive integer.');
    if (maxViews < committedViews || budget < committedBudgetMinor) {
        fail('Campaign limits cannot be lower than already reserved views or rewards.', 409);
    }
    const status = values.status || 'INACTIVE';
    if (!['ACTIVE', 'INACTIVE'].includes(status)) fail('Campaign status is invalid.');
    if (status === 'ACTIVE' && endsAt <= new Date()) fail('An ended campaign cannot be active.', 409);
    const data = { name: values.name.trim(), video: video._id, startsAt, endsAt,
        rewardAmount: fromMinorUnits(reward), minimumCompletionPercent: percent,
        maximumEligibleViews: maxViews, budget: fromMinorUnits(budget), status, changeReason: reason };
    if (campaign) {
        campaign.set(data);
        await campaign.save();
    } else {
        campaign = await AffiliateVideoCampaign.create({ ...data, createdBy: actor });
    }
    await writeAudit({ actor, action: id ? 'AFFILIATE_VIDEO_CAMPAIGN_UPDATED' : 'AFFILIATE_VIDEO_CAMPAIGN_CREATED',
        resourceType: 'AffiliateVideoCampaign', resourceId: campaign._id, reason, before: previous,
        after: campaign.toObject(), req });
    return campaign;
}

async function listActiveCampaignsForAffiliate(userId) {
    await assertAffiliateFeatureEnabled();
    const affiliate = await AffiliateProfile.findOne({ user: userId, status: 'ACTIVE' }).select('_id');
    if (!affiliate) fail('Only active affiliates can view video campaigns.', 403);
    const now = new Date();
    const rewardWindow = await AffiliateRewardWindow.exists({
        affiliate: affiliate._id,
        status: 'ACTIVE',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
    });
    if (!rewardWindow) return [];
    const campaigns = await AffiliateVideoCampaign.find({
        status: 'ACTIVE',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
    }).populate({ path: 'video', match: { active: true }, select: 'title thumbnailUrl durationSeconds' })
        .sort({ startsAt: 1 }).lean();
    return campaigns.filter((campaign) => campaign.video && hasCampaignCapacity(campaign)).map((campaign) => ({
        ...campaign,
        rewardAmount: campaign.rewardAmount.toString(),
    }));
}

function hasCampaignCapacity(campaign) {
    const rewardMinor = toMinorUnits(campaign.rewardAmount);
    const budgetMinor = toMinorUnits(campaign.budget);
    return (campaign.committedEligibleViews || 0) < campaign.maximumEligibleViews
        && (campaign.committedBudgetMinor || 0) + rewardMinor <= budgetMinor;
}

async function getReferralVideo(token) {
    await assertAffiliateFeatureEnabled();
    const referral = await AffiliateReferralLink.findOne({ token, active: true }).select('affiliate kind videoCampaign');
    if (!referral) fail('Video referral link not found.', 404);
    if (referral.kind !== 'VIDEO_CAMPAIGN' || !referral.videoCampaign) return null;
    const now = new Date();
    const [affiliate, campaign] = await Promise.all([
        AffiliateProfile.exists({ _id: referral.affiliate, status: 'ACTIVE' }),
        AffiliateVideoCampaign.findOne({
            _id: referral.videoCampaign,
            status: 'ACTIVE',
            startsAt: { $lte: now },
            endsAt: { $gt: now },
        }).populate({ path: 'video', match: { active: true }, select: 'title secureUrl thumbnailUrl durationSeconds' }).lean(),
    ]);
    if (!affiliate || !campaign?.video || !hasCampaignCapacity(campaign)) fail('This video campaign is no longer available.', 410);
    return {
        name: campaign.name,
        video: campaign.video,
        startsAt: campaign.startsAt,
        endsAt: campaign.endsAt,
        rewardAmount: campaign.rewardAmount.toString(),
        minimumCompletionPercent: campaign.minimumCompletionPercent,
    };
}

module.exports = {
    issueUploadSignature, createVideo, updateVideo, saveCampaign,
    listActiveCampaignsForAffiliate, getReferralVideo, MAX_BYTES, MAX_DURATION, FORMATS,
};
