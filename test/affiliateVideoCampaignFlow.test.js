const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const configService = require('../services/affiliateConfigService');
const AffiliateProfile = require('../models/AffiliateProfile');
const AffiliateRewardWindow = require('../models/AffiliateRewardWindow');
const AffiliateVideo = require('../models/AffiliateVideo');
const AffiliateVideoCampaign = require('../models/AffiliateVideoCampaign');
const AffiliateReferralLink = require('../models/AffiliateReferralLink');
const AffiliateReferralEvent = require('../models/AffiliateReferralEvent');
const User = require('../models/User');

process.env.JWT_SECRET = 'test-video-campaign-session-secret';

test('new video sessions reject viewers without a phone-verified account before creating events', async (t) => {
    const affiliateId = new mongoose.Types.ObjectId();
    const campaignId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    t.mock.method(configService, 'assertAffiliateFeatureEnabled', async () => ({ referralConsentVersion: 'policy-v1' }));
    t.mock.method(AffiliateReferralLink, 'findOne', async () => ({
        kind: 'VIDEO_CAMPAIGN',
        affiliate: affiliateId,
        videoCampaign: campaignId,
    }));
    t.mock.method(User, 'findById', () => ({ select: async () => ({ phoneVerifiedAt: null }) }));
    t.mock.method(AffiliateReferralEvent, 'create', async () => {
        assert.fail('A video event must not be created for an unverified viewer.');
    });

    const referralService = require('../services/affiliateReferralService');
    await assert.rejects(
        referralService.startVideoSession(userId, 'share-token', {
            body: { consentGranted: true, consentVersion: 'policy-v1' },
        }),
        (error) => error.statusCode === 403 && /Verify your mobile number/.test(error.message),
    );
});

test('affiliate campaign listing excludes exhausted caps and returns serializable reward amounts', async (t) => {
    const affiliateId = new mongoose.Types.ObjectId();
    const makeCampaign = (overrides = {}) => ({
        _id: new mongoose.Types.ObjectId(),
        rewardAmount: mongoose.Types.Decimal128.fromString('5.00'),
        budget: mongoose.Types.Decimal128.fromString('10.00'),
        maximumEligibleViews: 10,
        committedEligibleViews: 0,
        committedBudgetMinor: 0,
        video: { title: 'Active video', durationSeconds: 30 },
        ...overrides,
    });
    const available = makeCampaign();
    const fullViews = makeCampaign({ committedEligibleViews: 10 });
    const fullBudget = makeCampaign({ committedBudgetMinor: 600 });
    t.mock.method(configService, 'assertAffiliateFeatureEnabled', async () => ({ enabled: true }));
    t.mock.method(AffiliateProfile, 'findOne', () => ({ select: async () => ({ _id: affiliateId }) }));
    t.mock.method(AffiliateRewardWindow, 'exists', async () => true);
    t.mock.method(AffiliateVideoCampaign, 'find', () => ({
        populate() { return this; },
        sort() { return this; },
        lean: async () => [available, fullViews, fullBudget],
    }));

    const videoService = require('../services/affiliateVideoService');
    const campaigns = await videoService.listActiveCampaignsForAffiliate(new mongoose.Types.ObjectId());
    assert.deepEqual(campaigns.map((campaign) => campaign._id), [available._id]);
    assert.equal(campaigns[0].rewardAmount, '5.00');
});

test('campaign edits cannot reduce caps below reserved video rewards', async (t) => {
    const actor = new mongoose.Types.ObjectId();
    const videoId = new mongoose.Types.ObjectId();
    const campaign = new AffiliateVideoCampaign({
        name: 'Campaign',
        video: videoId,
        startsAt: new Date('2026-01-01T00:00:00Z'),
        endsAt: new Date('2099-01-01T00:00:00Z'),
        rewardAmount: mongoose.Types.Decimal128.fromString('5.00'),
        minimumCompletionPercent: 90,
        maximumEligibleViews: 10,
        budget: mongoose.Types.Decimal128.fromString('50.00'),
        committedEligibleViews: 4,
        committedBudgetMinor: 2000,
        status: 'ACTIVE',
        createdBy: actor,
        changeReason: 'Approved campaign terms',
    });
    t.mock.method(AffiliateVideoCampaign, 'findById', async () => campaign);
    t.mock.method(AffiliateVideo, 'findById', async () => ({ _id: videoId, active: true }));
    const videoService = require('../services/affiliateVideoService');
    await assert.rejects(
        videoService.saveCampaign(String(campaign._id), {
            maximumEligibleViews: 3,
            changeReason: 'Reduce campaign view cap',
        }, actor),
        /limits cannot be lower/,
    );
    await assert.rejects(
        videoService.saveCampaign(String(campaign._id), {
            budget: '19.99',
            changeReason: 'Reduce campaign budget',
        }, actor),
        /limits cannot be lower/,
    );
});
