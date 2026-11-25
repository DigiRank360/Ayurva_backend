const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { cloudinary } = require('../config/cloudinary');
const Video = require('../models/AffiliateVideo');
const Campaign = require('../models/AffiliateVideoCampaign');
const Audit = require('../models/AffiliateAuditLog');
const User = require('../models/User');
const service = require('../services/affiliateVideoService');
const router = require('../routes/affiliateVideoAdminRoutes');
const { errorHandler } = require('../middleware/errorMiddleware');

process.env.JWT_SECRET = 'test-video-signing-secret';
const actor = new mongoose.Types.ObjectId();
const config = { cloud_name: 'example', api_key: 'public-key', api_secret: 'test-secret' };

function setup(t) {
    t.mock.method(cloudinary, 'config', () => config);
    t.mock.method(Audit, 'create', async () => [{}]);
}

function asset(publicId, overrides = {}) {
    return {
        public_id: publicId, resource_type: 'video', type: 'upload',
        secure_url: 'https://res.cloudinary.com/example/video/upload/example.mp4',
        created_at: new Date().toISOString(), format: 'mp4', bytes: 10000,
        video_duration: 125, version: 123, ...overrides,
    };
}

test('upload and campaign endpoints require authentication, administrator role and verified MFA', async (t) => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', router);
    app.use(errorHandler);
    const server = await new Promise((resolve) => {
        const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}/api/admin/affiliate-videos/upload-signature`;
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    let user = { _id: actor, roles: ['customer'], accountStatus: 'ACTIVE' };
    t.mock.method(User, 'findById', () => ({ select: async () => user }));
    const auth = (mfaVerified) => ({ authorization: `Bearer ${jwt.sign({ id: String(actor), mfaVerified }, process.env.JWT_SECRET)}` });
    assert.equal((await fetch(url, { method: 'POST', headers: auth(true) })).status, 403);
    user = { _id: actor, roles: ['affiliate_manager'], accountStatus: 'ACTIVE' };
    assert.equal((await fetch(url, { method: 'POST', headers: auth(false) })).status, 403);
    setup(t);
    assert.equal((await fetch(url, { method: 'POST', headers: auth(true) })).status, 200);
});

test('upload signature fixes the unique public ID and disallows replacement', (t) => {
    setup(t);
    const first = service.issueUploadSignature(actor);
    const second = service.issueUploadSignature(actor);
    assert.notEqual(first.params.public_id, second.params.public_id);
    assert.match(first.params.public_id, /^ayurvapro\/affiliate-videos\//);
    assert.equal(first.params.overwrite, false);
    assert.equal(first.signature, cloudinary.utils.api_sign_request(first.params, config.api_secret));
    assert.equal(JSON.stringify(first).includes(config.api_secret), false);
});

test('rejects forged or another administrator’s upload ticket', async (t) => {
    setup(t);
    const signed = service.issueUploadSignature(actor);
    await assert.rejects(service.createVideo({ title: 'Video', changeReason: 'Test upload', uploadTicket: `${signed.uploadTicket}x` }, actor), /invalid or expired/);
    await assert.rejects(service.createVideo({ title: 'Video', changeReason: 'Test upload', uploadTicket: signed.uploadTicket }, new mongoose.Types.ObjectId()), /invalid/);
});

test('registers only verified Cloudinary metadata and rejects duplicate public IDs', async (t) => {
    setup(t);
    const signed = service.issueUploadSignature(actor);
    const verified = asset(signed.params.public_id);
    t.mock.method(Video, 'exists', async () => false);
    t.mock.method(cloudinary.api, 'resource', async (id, options) => {
        assert.equal(id, signed.params.public_id);
        assert.deepEqual(options, { resource_type: 'video', type: 'upload', media_metadata: true });
        return verified;
    });
    t.mock.method(cloudinary, 'url', () => 'https://res.cloudinary.com/example/video/upload/example.jpg');
    let saved;
    t.mock.method(Video, 'create', async (input) => { saved = input; return { _id: new mongoose.Types.ObjectId(), ...input }; });
    await service.createVideo({ title: 'Video', changeReason: 'Approved upload', uploadTicket: signed.uploadTicket, durationSeconds: 1 }, actor);
    assert.equal(saved.durationSeconds, 125);
    assert.equal(saved.secureUrl, verified.secure_url);
    assert.equal(saved.publicId, verified.public_id);
    Video.exists.mock.mockImplementation(async () => true);
    await assert.rejects(service.createVideo({ title: 'Video', changeReason: 'Approved upload', uploadTicket: signed.uploadTicket }, actor), /already been registered/);
    assert.ok(Video.schema.indexes().some(([keys, options]) => keys.publicId === 1 && options.unique));
});

test('rejects unsupported format, oversized assets, invalid duration and failed Cloudinary lookup', async (t) => {
    setup(t);
    const signed = service.issueUploadSignature(actor);
    const input = { title: 'Video', changeReason: 'Approved upload', uploadTicket: signed.uploadTicket };
    t.mock.method(Video, 'exists', async () => false);
    let current = asset(signed.params.public_id, { format: 'avi' });
    t.mock.method(cloudinary.api, 'resource', async () => current);
    await assert.rejects(service.createVideo(input, actor), /format/);
    current = asset(signed.params.public_id, { bytes: service.MAX_BYTES + 1 });
    await assert.rejects(service.createVideo(input, actor), /500 MiB/);
    current = asset(signed.params.public_id, { video_duration: service.MAX_DURATION + 1 });
    await assert.rejects(service.createVideo(input, actor), /duration/);
    cloudinary.api.resource.mock.mockImplementation(async () => { const error = new Error('not found'); error.http_code = 404; throw error; });
    await assert.rejects(service.createVideo(input, actor), /not found/);
    cloudinary.api.resource.mock.mockImplementation(async () => { throw new Error('connection failed'); });
    t.mock.method(console, 'error', () => {});
    await assert.rejects(service.createVideo(input, actor), (error) => error.statusCode === 502);
});

test('creates and updates isolated video campaigns with validated budget and default threshold', async (t) => {
    setup(t);
    const videoId = new mongoose.Types.ObjectId();
    t.mock.method(Video, 'findById', async () => ({ _id: videoId, active: true }));
    let saved;
    t.mock.method(Campaign, 'create', async (data) => {
        saved = new Campaign(data);
        return saved;
    });
    const input = { name: 'Campaign', video: String(videoId), startsAt: '2026-01-01T00:00:00Z',
        endsAt: '2099-01-01T00:00:00Z', rewardAmount: '5.50', maximumEligibleViews: 50,
        budget: '100.00', changeReason: 'Approved campaign' };
    await service.saveCampaign(null, input, actor);
    assert.equal(saved.minimumCompletionPercent, 90);
    assert.equal(saved.status, 'INACTIVE');
    assert.equal(saved.rewardAmount.toString(), '5.50');
    t.mock.method(Campaign, 'findById', async () => saved);
    t.mock.method(saved, 'save', async () => saved);
    await service.saveCampaign(String(saved._id), { status: 'ACTIVE', minimumCompletionPercent: 95, changeReason: 'Activate campaign' }, actor);
    assert.equal(saved.status, 'ACTIVE');
    assert.equal(saved.minimumCompletionPercent, 95);
    await assert.rejects(service.saveCampaign(null, { ...input, budget: '1.00' }, actor), /at least one reward/);
    await assert.rejects(service.saveCampaign(null, { ...input, minimumCompletionPercent: 101 }, actor), /percentage/);
});

test('deactivation is soft and refuses videos attached to active campaigns', async (t) => {
    setup(t);
    const video = new Video({ title: 'Video', publicId: 'test', secureUrl: 'https://example.com/v',
        thumbnailUrl: 'https://example.com/t', durationSeconds: 20, bytes: 100,
        format: 'mp4', createdBy: actor });
    t.mock.method(Video, 'findById', async () => video);
    t.mock.method(video, 'save', async () => video);
    t.mock.method(Campaign, 'exists', async () => true);
    await assert.rejects(service.updateVideo(String(video._id), { changeReason: 'Disable video' }, actor, null, true), /active campaigns/);
    assert.equal(video.active, true);
    Campaign.exists.mock.mockImplementation(async () => false);
    await service.updateVideo(String(video._id), { changeReason: 'Disable video' }, actor, null, true);
    assert.equal(video.active, false);
});
