const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const AffiliateProfile = require('../models/AffiliateProfile');
const AffiliateUser = require('../models/AffiliateUser');
const User = require('../models/User');
const Cart = require('../models/Cart');
const { fromMinorUnits, percentageOfMinorUnits, toMinorUnits } = require('../utils/affiliateMoney');
const { verifyTotp } = require('../utils/totp');
const { encryptSupportNote, decryptSupportNote } = require('../utils/affiliateSupportCrypto');
const { isValidRazorpaySignature } = require('../services/retailPaymentService');
const { optionalProtect, requireAffiliateRoles } = require('../middleware/affiliateAuthorization');
const { protect } = require('../middleware/authMiddleware');
const { protectAffiliate } = require('../middleware/affiliateAuthMiddleware');
const jwt = require('jsonwebtoken');

test('checkout consents accept only their current policy versions and are audited', async (t) => {
    const AffiliateProgramConfig = require('../models/AffiliateProgramConfig');
    const AffiliateConsent = require('../models/AffiliateConsent');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const { recordConsent } = require('../services/affiliateService');
    const user = new mongoose.Types.ObjectId();
    const profileId = new mongoose.Types.ObjectId();
    const config = { affiliateAgreementVersion: 'agreement-v2', termsVersion: 'terms-v3', privacyVersion: 'privacy-v4' };
    const saved = [];
    const audits = [];
    t.mock.method(AffiliateProgramConfig, 'findOne', () => ({ sort: () => ({ lean: async () => config }) }));
    t.mock.method(AffiliateProfile, 'findOne', () => ({ select: async () => ({ _id: profileId }) }));
    t.mock.method(AffiliateConsent, 'create', async (entry) => {
        const consent = { ...entry, _id: new mongoose.Types.ObjectId() };
        saved.push(consent);
        return consent;
    });
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => { audits.push(...entries); return entries; });

    for (const [purpose, version] of [
        ['AFFILIATE_AGREEMENT', 'agreement-v2'],
        ['TERMS', 'terms-v3'],
        ['PRIVACY', 'privacy-v4'],
    ]) {
        const result = await recordConsent(user, { purpose, version, granted: true });
        assert.equal(result.affiliate, profileId);
        assert.equal(result.purpose, purpose);
        assert.equal(result.version, version);
        assert.equal(result.granted, true);
        await assert.rejects(recordConsent(user, { purpose, version: 'obsolete', granted: true }), /purpose or version is invalid/);
    }
    await assert.rejects(recordConsent(user, { purpose: 'UNKNOWN', version: 'terms-v3', granted: true }), /purpose or version is invalid/);
    assert.equal(saved.length, 3);
    assert.equal(audits.length, 3);
    assert.ok(audits.every((entry) => entry.action === 'CONSENT_GRANTED'));
});

test('affiliate activation rejects withdrawn agreement consent', async (t) => {
    const AffiliateProgramConfig = require('../models/AffiliateProgramConfig');
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateConsent = require('../models/AffiliateConsent');
    const { activateAffiliateFromOrder } = require('../services/affiliateSettlementService');
    const profile = { status: 'PENDING_PAYMENT', riskStatus: 'CLEAR', save: async () => {} };
    const config = {
        featureEnabled: true, attributionWindowDays: 30, attributionMode: 'FIRST_CLICK',
        visitorUniquenessDays: 30, watchThresholdSeconds: 15, dailyCapMode: 'RESERVE_ON_RECEIPT',
        renewalMode: 'EXTEND_ACTIVE', qualifyingRenewalTier: 'SAME_TIER',
        rewardWindowStartConvention: 'ACTIVATION_INSTANT', commissionBasePolicy: 'NET_COLLECTED',
        partialRefundMode: 'PRO_RATA', payoutMinimum: 100, selfReferralPolicy: 'HOLD_RISK',
        affiliateAgreementVersion: 'agreement-v1', termsVersion: 'terms-v1', privacyVersion: 'privacy-v1',
        supportConsentVersion: 'support-v1', referralConsentVersion: 'referral-v1', kycConsentVersion: 'kyc-v1',
    };
    t.mock.method(AffiliateProfile, 'findOne', () => ({ session: async () => profile }));
    t.mock.method(AffiliateProgramConfig, 'findOne', () => ({
        sort: () => ({ session: () => ({ lean: async () => config }) }),
    }));
    t.mock.method(AffiliatePackage, 'findById', () => ({ session: async () => ({ _id: 'package', code: 'SILVER' }) }));
    t.mock.method(AffiliateUser, 'findById', () => ({ session: async () => ({ phoneVerifiedAt: new Date() }) }));
    t.mock.method(AffiliateConsent, 'findOne', (filter) => {
        assert.equal(filter.purpose, 'AFFILIATE_AGREEMENT');
        assert.equal(Object.hasOwn(filter, 'granted'), false);
        return { sort: (order) => {
            assert.deepEqual(order, { occurredAt: -1, _id: -1 });
            return { session: async () => ({ granted: false }) };
        } };
    });

    await activateAffiliateFromOrder({ purchaseType: 'AFFILIATE_PACKAGE', affiliatePackage: 'package', user: 'user' }, {});
    assert.equal(profile.status, 'PENDING_VERIFICATION');
    assert.match(profile.statusReason, /consents are required/);
});

test('risk review queue includes verification details and falls back to registration date of birth', async (t) => {
    const { listRiskReviewProfiles } = require('../controllers/affiliateController');
    const existingDob = new Date('1991-04-02T00:00:00.000Z');
    const registeredDob = new Date('1990-03-01T00:00:00.000Z');
    const verifiedAt = new Date('2026-01-01T00:00:00.000Z');
    const originalFind = AffiliateProfile.find.bind(AffiliateProfile);
    let query;
    t.mock.method(AffiliateProfile, 'find', (...args) => {
        query = originalFind(...args);
        t.mock.method(query, 'exec', async () => [
            { profile: { legalName: 'First', dateOfBirth: existingDob }, phoneVerifiedAt: verifiedAt, user: { dateOfBirth: registeredDob } },
            { profile: { legalName: 'Second' }, phoneVerifiedAt: verifiedAt, user: { dateOfBirth: registeredDob } },
            { profile: { legalName: 'Third' }, user: {} },
        ]);
        return query;
    });
    let result;
    await listRiskReviewProfiles({}, { json(value) { result = value; } }, (error) => { throw error; });
    assert.equal(query.projection().phoneVerifiedAt, 1);
    assert.equal(query.projection()['profile.legalName'], 1);
    assert.equal(query.projection()['profile.dateOfBirth'], 1);
    assert.match(query.getPopulatedPaths().join(','), /user/);
    assert.match(query._mongooseOptions.populate.user.select, /\bdateOfBirth\b/);
    assert.equal(result[0].profile.dateOfBirth, existingDob);
    assert.equal(result[1].profile.dateOfBirth, registeredDob);
    assert.equal(result[1].phoneVerifiedAt, verifiedAt);
    assert.equal(result[2].profile.dateOfBirth, null);
});

test('Affiliate accounts use a separate collection from general users', () => {
    assert.equal(AffiliateUser.collection.name, 'affiliateusers');
    assert.notEqual(AffiliateUser.collection.name, User.collection.name);
});

test('affiliate profile and cart indexes match their unique index definitions', () => {
    const affiliateIdIndexes = AffiliateProfile.schema.indexes().filter(([keys]) => keys.affiliateId);
    const referralCodeIndexes = AffiliateProfile.schema.indexes().filter(([keys]) => keys.referralCode);
    const cartIndexes = Cart.schema.indexes();

    assert.deepEqual(affiliateIdIndexes, [[{ affiliateId: 1 }, { unique: true }]]);
    assert.deepEqual(referralCodeIndexes, [[{ referralCode: 1 }, { unique: true }]]);
    assert.equal(cartIndexes.filter(([keys]) => keys.user).length, 1);
    assert.equal(cartIndexes.filter(([keys]) => keys.sessionId).length, 1);
});

test('affiliate money uses exact paise and basis-point rounding', () => {
    assert.equal(toMinorUnits(mongoose.Types.Decimal128.fromString('12.30')), 1230);
    assert.equal(fromMinorUnits(1230).toString(), '12.30');
    assert.equal(percentageOfMinorUnits(1899, '15'), 285);
    assert.throws(() => toMinorUnits('1.001'), /at most two fractional digits/);
});

test('TOTP accepts the expected SHA-1 test-vector code and rejects malformed codes', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    assert.equal(verifyTotp(secret, '287082', 30_000, 0), true);
    assert.equal(verifyTotp(secret, '28708x', 30_000, 0), false);
});

test('Razorpay payment signatures are matched without accepting altered data', () => {
    const secret = 'test-secret';
    const orderId = 'order_123';
    const paymentId = 'pay_456';
    const signature = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
    assert.equal(isValidRazorpaySignature({ orderId, paymentId, signature, secret }), true);
    const alteredSignature = `${signature[0] === '0' ? '1' : '0'}${signature.slice(1)}`;
    assert.equal(isValidRazorpaySignature({ orderId, paymentId, signature: alteredSignature, secret }), false);
});

test('support notes are authenticated-encrypted with the dedicated key', () => {
    const previousKey = process.env.AFFILIATE_SUPPORT_ENCRYPTION_KEY;
    process.env.AFFILIATE_SUPPORT_ENCRYPTION_KEY = 'ab'.repeat(32);
    try {
        const encrypted = encryptSupportNote('Private doctor note');
        assert.equal(decryptSupportNote(encrypted.encrypted, encrypted.iv, encrypted.authTag), 'Private doctor note');
        const tampered = Buffer.from(encrypted.encrypted);
        tampered[0] ^= 1;
        assert.throws(() => decryptSupportNote(tampered, encrypted.iv, encrypted.authTag));
    } finally {
        if (previousKey === undefined) delete process.env.AFFILIATE_SUPPORT_ENCRYPTION_KEY;
        else process.env.AFFILIATE_SUPPORT_ENCRYPTION_KEY = previousKey;
    }
});

test('privileged affiliate routes require an MFA-verified token', () => {
    const middleware = requireAffiliateRoles('finance_operator');
    const req = { user: { roles: ['finance_operator'] }, auth: { mfaVerified: false } };
    const res = {
        statusCode: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
    let called = false;
    middleware(req, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 403);
});

test('video referral routes permit guest traffic with optional authentication', () => {
    const router = require('../routes/affiliateRoutes');
    for (const path of ['/videos/:token/start', '/videos/progress']) {
        const layer = router.stack.find((item) => item.route?.path === path && item.route.methods.post);
        assert.ok(layer, `${path} route exists`);
        assert.equal(layer.route.stack[0].handle, optionalProtect);
    }

    let called = false;
    optionalProtect({ headers: {}, cookies: {} }, {}, () => { called = true; });
    assert.equal(called, true);
});

test('affiliate applicants can access their own status and portal settings as customers', () => {
    const router = require('../routes/affiliateRoutes');
    const { protectAffiliate } = require('../middleware/affiliateAuthMiddleware');
    for (const path of ['/profile/status', '/portal-settings']) {
        const layer = router.stack.find((item) => item.route?.path === path && item.route.methods.get);
        assert.ok(layer, `${path} route exists`);
        assert.equal(layer.route.stack[0].handle, protectAffiliate);

        let called = false;
        layer.route.stack[1].handle(
            { user: { roles: ['customer'] }, auth: {} },
            { status() { return this; }, json() {} },
            () => { called = true; },
        );
        assert.equal(called, true, `${path} allows a customer to check their own affiliate onboarding`);
    }
});

test('Affiliate package and payment endpoints require Affiliate authentication', () => {
    const router = require('../routes/affiliateRoutes');
    const publicPackages = router.stack.find((item) => item.route?.path === '/public-packages' && item.route.methods.get);
    assert.ok(publicPackages, 'public package catalogue route exists');
    assert.equal(publicPackages.route.stack.length, 1, 'public catalogue does not require Affiliate authentication');

    const protectedRoutes = [
        ['GET', '/packages'],
        ['POST', '/payment/create-order'],
        ['POST', '/payment/verify'],
    ];

    for (const [method, path] of protectedRoutes) {
        const layer = router.stack.find((item) => item.route?.path === path && item.route.methods[method.toLowerCase()]);
        assert.ok(layer, `${method} ${path} route exists`);
        assert.equal(layer.route.stack[0].handle, protectAffiliate);
    }
});

test('Affiliate and general-user guards reject tokens issued for the other portal', async () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'test-jwt-secret';
    const response = () => ({
        statusCode: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    });
    try {
        const affiliateToken = jwt.sign({ id: new mongoose.Types.ObjectId(), aud: 'affiliate' }, process.env.JWT_SECRET);
        const mainResponse = response();
        let mainNextCalled = false;
        await protect(
            { headers: { authorization: `Bearer ${affiliateToken}` }, cookies: {} },
            mainResponse,
            () => { mainNextCalled = true; },
        );
        assert.equal(mainResponse.statusCode, 401);
        assert.equal(mainNextCalled, false);

        const mainToken = jwt.sign({ id: new mongoose.Types.ObjectId() }, process.env.JWT_SECRET);
        const affiliateResponse = response();
        let affiliateNextCalled = false;
        await protectAffiliate(
            { headers: { authorization: `Bearer ${mainToken}` }, cookies: {} },
            affiliateResponse,
            () => { affiliateNextCalled = true; },
        );
        assert.equal(affiliateResponse.statusCode, 401);
        assert.equal(affiliateNextCalled, false);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test('affiliate configuration version listing is manager-only and MFA-gated', () => {
    const router = require('../routes/affiliateRoutes');
    const layer = router.stack.find((item) => item.route?.path === '/admin/config/versions' && item.route.methods.get);
    assert.ok(layer, 'configuration versions route exists');
    assert.equal(layer.route.stack[0].handle, protect);

    const authorize = layer.route.stack[1].handle;
    let called = false;
    authorize(
        { user: { roles: ['affiliate_manager'] }, auth: { mfaVerified: false } },
        { status() { return this; }, json() {} },
        () => { called = true; },
    );
    assert.equal(called, false, 'manager access requires verified MFA');

    authorize(
        { user: { roles: ['affiliate_manager'] }, auth: { mfaVerified: true } },
        { status() { return this; }, json() {} },
        () => { called = true; },
    );
    assert.equal(called, true);
});
