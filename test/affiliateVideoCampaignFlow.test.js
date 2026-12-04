const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const configService = require('../services/affiliateConfigService');
const AffiliateProfile = require('../models/AffiliateProfile');
const AffiliateUser = require('../models/AffiliateUser');
const AffiliateRewardWindow = require('../models/AffiliateRewardWindow');
const AffiliateVideo = require('../models/AffiliateVideo');
const AffiliateVideoCampaign = require('../models/AffiliateVideoCampaign');
const AffiliateReferralLink = require('../models/AffiliateReferralLink');
const AffiliateReferralEvent = require('../models/AffiliateReferralEvent');
const AffiliateVisitorRewardLock = require('../models/AffiliateVisitorRewardLock');
const AffiliateWalletEntry = require('../models/AffiliateWalletEntry');
const ledgerService = require('../services/affiliateLedgerService');
const User = require('../models/User');

process.env.JWT_SECRET = 'test-video-campaign-session-secret';

test('video views require verified login for a single pending reward', async (t) => {
    const affiliateId = new mongoose.Types.ObjectId();
    const campaignId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const ownerId = new mongoose.Types.ObjectId();
    const referralId = new mongoose.Types.ObjectId();
    const events = [];
    let verified = false;
    let ownerPhone = '+919999999999';
    t.mock.method(configService, 'assertAffiliateFeatureEnabled', async () => ({
        referralConsentVersion: 'policy-v1', visitorUniquenessDays: 30, attributionWindowDays: 30,
    }));
    t.mock.method(AffiliateReferralLink, 'findOne', async () => ({
        _id: referralId,
        kind: 'VIDEO_CAMPAIGN',
        affiliate: affiliateId,
        videoCampaign: campaignId,
    }));
    t.mock.method(User, 'findById', () => ({ select: async () => ({ phone: '+911234567890', phoneVerifiedAt: verified ? new Date() : null }) }));
    t.mock.method(AffiliateUser, 'findById', () => ({ select: async () => ({ phone: ownerPhone }) }));
    t.mock.method(AffiliateProfile, 'findOne', async () => ({ _id: affiliateId, user: ownerId }));
    t.mock.method(AffiliateRewardWindow, 'findOne', () => ({ sort: async () => ({}) }));
    const campaign = { _id: campaignId, minimumCompletionPercent: 50, rewardAmount: mongoose.Types.Decimal128.fromString('23.50'), video: { durationSeconds: 4 } };
    t.mock.method(AffiliateVideoCampaign, 'findOne', () => ({ populate: async () => campaign }));
    t.mock.method(AffiliateReferralEvent, 'create', async (input) => {
        const make = (values) => {
            const event = { ...values, _id: new mongoose.Types.ObjectId(), save: async () => {} };
            if (event.eventType === 'VIDEO_START') event.eventAt = new Date(Date.now() - 30000);
            events.push(event);
            return event;
        };
        return Array.isArray(input) ? input.map(make) : make(input);
    });
    t.mock.method(AffiliateReferralEvent, 'findOne', (query) => {
        if (query._id) return { select: async () => events.find((event) => String(event._id) === String(query._id)) };
        return Promise.resolve(events.find((event) => event.videoSessionHash === query.videoSessionHash && event.eventType === query.eventType) || null);
    });
    t.mock.method(AffiliateReferralEvent, 'find', (query) => ({
        select: async () => events.filter((event) => event.videoSessionHash === query.videoSessionHash && query.eventType.$in.includes(event.eventType)),
    }));
    t.mock.method(AffiliateReferralEvent, 'exists', async () => {
        assert.fail('An ineligible view must not attempt to claim a reward.');
    });

    const referralService = require('../services/affiliateReferralService');
    const req = { body: { consentGranted: true, consentVersion: 'policy-v1' }, cookies: {}, res: { cookie() {}, clearCookie() {} } };
    const guest = await referralService.startVideoSession(null, 'share-token', req);
    assert.equal(guest.rewardEligible, false);
    assert.equal((await referralService.recordVideoProgress(null, guest.sessionToken, 'VIDEO_25')).accepted, true);
    const guestComplete = await referralService.recordVideoProgress(userId, guest.sessionToken, 'VIDEO_COMPLETE');
    assert.equal(guestComplete.reason, 'PHONE_VERIFICATION_REQUIRED');
    assert.equal(guestComplete.qualified, false);
    assert.equal(events.find((event) => String(event._id) === String(guestComplete.eventId)).reasonCode, 'PHONE_VERIFICATION_REQUIRED');
    const unverified = await referralService.startVideoSession(userId, 'share-token', req);
    assert.equal(unverified.rewardEligible, false);
    await assert.rejects(referralService.recordVideoProgress(null, unverified.sessionToken, 'VIDEO_25'), /belongs to another account/);
    verified = true;
    const eligible = await referralService.startVideoSession(userId, 'share-token', req);
    assert.equal(eligible.rewardEligible, true);
    assert.equal((await referralService.recordVideoProgress(userId, unverified.sessionToken, 'VIDEO_25')).accepted, true);
    assert.equal((await referralService.recordVideoProgress(userId, unverified.sessionToken, 'VIDEO_COMPLETE')).reason, 'PHONE_VERIFICATION_REQUIRED');
    ownerPhone = '+911234567890';
    await assert.rejects(referralService.startVideoSession(userId, 'share-token', req), /self-referrals/);

    const entries = [];
    t.mock.method(mongoose, 'startSession', async () => ({
        withTransaction: async (callback) => callback(),
        endSession: async () => {},
    }));
    AffiliateReferralEvent.exists.mock.mockImplementation(async () => false);
    AffiliateProfile.findOne.mock.mockImplementation(() => ({ select: () => ({ session: async () => ({ _id: affiliateId }) }) }));
    t.mock.method(AffiliateRewardWindow, 'exists', () => ({ session: async () => true }));
    t.mock.method(AffiliateVisitorRewardLock, 'findOne', () => ({ select: () => ({ session: async () => null }) }));
    t.mock.method(AffiliateVisitorRewardLock, 'create', async (values) => values);
    t.mock.method(AffiliateVideoCampaign, 'findOneAndUpdate', async () => campaign);
    t.mock.method(AffiliateWalletEntry, 'create', async (values) => {
        entries.push(...values);
        return values;
    });
    t.mock.method(AffiliateWalletEntry, 'aggregate', async () => entries.map((entry) => ({
        _id: entry.bucket, credits: mongoose.Types.Decimal128.fromString(String(entry.amount)),
        debits: mongoose.Types.Decimal128.fromString('0'),
    })));
    await referralService.recordVideoProgress(userId, eligible.sessionToken, 'VIDEO_25');
    const completed = await referralService.recordVideoProgress(userId, eligible.sessionToken, 'VIDEO_COMPLETE');
    assert.equal(completed.qualified, true);
    assert.equal(completed.status, 'PENDING_REVIEW');
    assert.equal(String(completed.rewardAmount), '23.50');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].bucket, 'PENDING');
    assert.equal(entries[0].direction, 'CREDIT');
    assert.equal((await ledgerService.getWalletSummary(affiliateId)).pending, 2350);
    const repeated = await referralService.recordVideoProgress(userId, eligible.sessionToken, 'VIDEO_COMPLETE');
    assert.equal(repeated.duplicate, true);
    assert.equal(String(repeated.rewardAmount), '23.50');
    assert.equal(entries.length, 1);
    events.find((event) => event.eventType === 'REWARD_QUALIFIED').status = 'REJECTED';
    const rejected = await referralService.recordVideoProgress(userId, eligible.sessionToken, 'VIDEO_COMPLETE');
    assert.equal(rejected.qualified, false);
    assert.equal(rejected.reason, 'REWARD_REJECTED');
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
