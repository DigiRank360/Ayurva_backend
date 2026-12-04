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
const { requireAffiliateRoles } = require('../middleware/affiliateAuthorization');
const { protect, optionalVideoProtect } = require('../middleware/authMiddleware');
const { protectAffiliate } = require('../middleware/affiliateAuthMiddleware');
const jwt = require('jsonwebtoken');

test('new package drafts get generated codes while existing codes create new versions', async (t) => {
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const { createPackageDraft } = require('../services/affiliateCatalogService');
    const saved = [];
    let forceCollision = false;
    t.mock.method(AffiliatePackage, 'findOne', ({ code }) => ({
        sort: () => ({ select: async () => forceCollision ? { version: 1 } : saved.filter((item) => item.code === code).at(-1) || null }),
    }));
    t.mock.method(AffiliatePackage, 'create', async (values) => {
        const doc = new AffiliatePackage(values);
        await doc.validate();
        saved.push(doc);
        return doc;
    });
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const input = {
        name: 'Package', mrp: '100', offerPrice: '100', stock: 5, durationMonths: 1,
        videoReward: '0', dailyReferralCap: 0, rewardWindowDays: 30,
        doctorSessionsPerMonth: 0, changeReason: 'Create package',
        items: [{ name: 'Product', quantity: 1, unitPrice: '100' }],
    };
    const actor = new mongoose.Types.ObjectId();
    const first = await createPackageDraft(input, actor);
    const second = await createPackageDraft(input, actor);
    assert.match(first.code, /^PKG-[A-F0-9]{24}$/);
    assert.equal(first.code, `PKG-${first._id.toString().toUpperCase()}`);
    assert.notEqual(first.code, second.code);
    assert.equal(first.version, 1);
    const nextVersion = await createPackageDraft({ ...input, code: first.code }, actor);
    assert.equal(nextVersion.code, first.code);
    assert.equal(nextVersion.version, 2);
    await assert.rejects(createPackageDraft({ ...input, code: first.code, newPackage: true }, actor), /Generated package code already exists/);
    await assert.rejects(createPackageDraft({ ...input, code: first.code, newPackage: 'true' }, actor), /flag must be a boolean/);
    await assert.rejects(createPackageDraft({ ...input, code: '' }, actor), /Package code/);
    forceCollision = true;
    await assert.rejects(createPackageDraft(input, actor), /Generated package code already exists/);
    assert.equal(saved.length, 3);
});

test('package drafts accept custom tiers and manually allocated product prices', async (t) => {
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const Product = require('../models/Product');
    const { createPackageDraft } = require('../services/affiliateCatalogService');
    const products = ['Fiber', 'Oil', 'Shots'].map((name) => ({
        _id: new mongoose.Types.ObjectId(), name, price: 500,
    }));
    const saved = [];
    t.mock.method(Product, 'find', async () => products);
    t.mock.method(AffiliatePackage, 'findOne', () => ({ sort: () => ({ select: async () => null }) }));
    t.mock.method(AffiliatePackage, 'create', async (record) => {
        const doc = new AffiliatePackage({ ...record, _id: new mongoose.Types.ObjectId() });
        await doc.validate();
        saved.push(doc);
        return doc;
    });
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const actor = new mongoose.Types.ObjectId();
    const input = {
        code: ' silver ', name: 'Silver package', durationMonths: 1, mrp: '2999',
        offerPrice: '2999', videoReward: '0', dailyReferralCap: 0,
        rewardWindowDays: 30, doctorSessionsPerMonth: 0, changeReason: 'Initial package',
        items: products.map((product, index) => ({
            product: String(product._id), quantity: 1, unitPrice: index === 2 ? '999' : '1000',
        })),
    };
    const silver = await createPackageDraft(input, actor);
    assert.equal(silver.code, 'SILVER');
    assert.equal(silver.offerPrice.toString(), '2999.00');
    assert.deepEqual(silver.items.map((item) => item.unitPriceSnapshot.toString()), ['1000.00', '1000.00', '999.00']);
    const goldInput = {
        ...input, code: 'gold', name: 'Gold package', durationMonths: 3, mrp: '9999',
        offerPrice: '9999', items: input.items.map((item) => ({ ...item, quantity: 3, unitPrice: '1111' })),
    };
    const gold = await createPackageDraft(goldInput, actor);
    assert.equal(gold.code, 'GOLD');
    assert.deepEqual(gold.items.map((item) => item.quantity), [3, 3, 3]);
    assert.equal(gold.offerPrice.toString(), '9999.00');
    assert.equal((await createPackageDraft({ ...input, code: 'new-tier' }, actor)).code, 'NEW-TIER');
    const legacy = await createPackageDraft({
        ...input, offerPrice: '1500', items: input.items.map(({ product, quantity }) => ({ product, quantity })),
    }, actor);
    assert.deepEqual(legacy.items.map((item) => item.unitPriceSnapshot.toString()), ['500.00', '500.00', '500.00']);
    await assert.rejects(createPackageDraft({ ...input, offerPrice: '2998' }, actor), /must equal the offer price/);
    await assert.rejects(createPackageDraft({
        ...input, items: input.items.map((item, index) => index ? item : { ...item, unitPrice: '-1' }),
    }, actor), /non-negative/);
    await assert.rejects(createPackageDraft({ ...input, code: 'bad code' }, actor), /Package code/);
    assert.equal(saved.length, 4);
    assert.equal(new AffiliateProfile({ packageTier: 'NEW-TIER' }).validateSync()?.errors.packageTier, undefined);
});

test('commission rule drafts support custom package codes', async (t) => {
    const AffiliateProgramConfig = require('../models/AffiliateProgramConfig');
    const AffiliateCommissionRule = require('../models/AffiliateCommissionRule');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const { createCommissionRule } = require('../services/affiliateCatalogService');
    t.mock.method(AffiliateProgramConfig, 'findOne', () => ({
        sort: () => ({ lean: async () => ({ commissionBasePolicy: 'OFFER_PRICE' }) }),
    }));
    t.mock.method(AffiliateCommissionRule, 'findOne', () => ({ sort: () => ({ select: async () => null }) }));
    t.mock.method(AffiliateCommissionRule, 'create', async (record) => {
        const doc = new AffiliateCommissionRule(record);
        await doc.validate();
        return doc;
    });
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const rule = await createCommissionRule({
        packageCode: 'new-tier', commissionBase: 'OFFER_PRICE', ratePercent: '10',
        settlementDays: 1, changeReason: 'Approved rule',
    }, new mongoose.Types.ObjectId());
    assert.equal(rule.packageCode, 'NEW-TIER');
});

test('checkout uses allocated prices and quantities for a custom package', async (t) => {
    const AffiliateProgramConfig = require('../models/AffiliateProgramConfig');
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const Product = require('../models/Product');
    const Order = require('../models/Order');
    const { createAffiliatePackageOrder } = require('../services/affiliateOrderService');
    const config = {
        featureEnabled: true, attributionWindowDays: 30, attributionMode: 'FIRST_CLICK',
        visitorUniquenessDays: 30, watchThresholdSeconds: 15, dailyCapMode: 'RESERVE_ON_RECEIPT',
        renewalMode: 'EXTEND_ACTIVE', qualifyingRenewalTier: 'SAME_TIER',
        rewardWindowStartConvention: 'ACTIVATION_INSTANT', commissionBasePolicy: 'OFFER_PRICE',
        partialRefundMode: 'PRO_RATA', payoutMinimum: 100, selfReferralPolicy: 'HOLD_RISK',
        affiliateAgreementVersion: 'v1', termsVersion: 'v1', privacyVersion: 'v1',
        supportConsentVersion: 'v1', referralConsentVersion: 'v1', kycConsentVersion: 'v1',
    };
    const productIds = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
    const packageRecord = {
        _id: new mongoose.Types.ObjectId(), code: 'NEW-TIER', name: 'Package', version: 1,
        durationMonths: 3, mrp: '9999', offerPrice: '9999', videoReward: '0',
        dailyReferralCap: 0, rewardWindowDays: 30, doctorSessionsPerMonth: 0,
        items: productIds.map((product) => ({ product, quantity: 3, nameSnapshot: 'Product', unitPriceSnapshot: '1111.00' })),
    };
    t.mock.method(AffiliateProgramConfig, 'findOne', () => ({ sort: () => ({ lean: async () => config }) }));
    t.mock.method(AffiliateUser, 'findById', async () => ({ accountStatus: 'ACTIVE' }));
    t.mock.method(AffiliatePackage, 'findOne', async () => packageRecord);
    t.mock.method(AffiliateProfile, 'findOne', async () => ({ status: 'PENDING_PAYMENT', riskStatus: 'CLEAR' }));
    t.mock.method(mongoose, 'startSession', async () => ({
        withTransaction: async (callback) => callback(), endSession: async () => {},
    }));
    let orderLookups = 0;
    t.mock.method(Order, 'findOne', () => ({ select: () => {
        orderLookups += 1;
        return orderLookups === 1 ? Promise.resolve(null) : { session: async () => null };
    } }));
    const quantities = [];
    t.mock.method(Product, 'findOneAndUpdate', async (filter, update) => {
        quantities.push([filter.stock.$gte, update.$inc.stock]);
        return { _id: filter._id, stock: 5, images: ['image'], save: async () => {} };
    });
    t.mock.method(Order, 'create', async (entries) => entries);
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const order = await createAffiliatePackageOrder('user', packageRecord._id, {
        name: 'Customer', phone: '1234567890', address: 'Street', city: 'City',
        state: 'State', postalCode: '123456', country: 'India',
    }, 'test-key-123', {});
    assert.equal(order.totalPrice, 9999);
    assert.deepEqual(order.orderItems.map(({ qty, price }) => [qty, price]), [[3, 1111], [3, 1111], [3, 1111]]);
    assert.deepEqual(quantities, [[3, -3], [3, -3], [3, -3]]);
    assert.equal(order.packageSnapshot.code, 'NEW-TIER');
});

test('manual package drafts save names, quantities and stock without catalogue products', async (t) => {
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const Product = require('../models/Product');
    const { createPackageDraft } = require('../services/affiliateCatalogService');
    t.mock.method(Product, 'find', () => { throw new Error('Manual products must not query the catalogue'); });
    t.mock.method(AffiliatePackage, 'findOne', () => ({ sort: () => ({ select: async () => null }) }));
    t.mock.method(AffiliatePackage, 'create', async (values) => {
        const doc = new AffiliatePackage(values);
        await doc.validate();
        return doc;
    });
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const base = {
        name: 'Package', mrp: '2999', offerPrice: '2999', stock: 5, durationMonths: 1,
        videoReward: '0', dailyReferralCap: 0, rewardWindowDays: 30,
        doctorSessionsPerMonth: 0, changeReason: 'Create package',
    };
    const names = ['Ayuva Fiber', 'Nabhi Oil', 'Ayuva Shots'];
    const silver = await createPackageDraft({
        ...base, code: 'SILVER',
        items: names.map((name, index) => ({ name, quantity: 1, unitPrice: index === 2 ? '999' : '1000' })),
    }, new mongoose.Types.ObjectId());
    assert.equal(silver.stock, 5);
    assert.deepEqual(silver.items.map((item) => item.nameSnapshot), names);
    assert.ok(silver.items.every((item) => item.manualItemId && !item.product));
    const gold = await createPackageDraft({
        ...base, code: 'GOLD', mrp: '9999', offerPrice: '9999', durationMonths: 3,
        items: names.map((name) => ({ name, quantity: 3, unitPrice: '1111' })),
    }, new mongoose.Types.ObjectId());
    assert.deepEqual(gold.items.map((item) => item.quantity), [3, 3, 3]);
    assert.equal(gold.offerPrice.toString(), '9999.00');
    await assert.rejects(createPackageDraft({
        ...base, code: 'SILVER', stock: -1, items: [{ name: names[0], quantity: 1, unitPrice: '2999' }],
    }, new mongoose.Types.ObjectId()), /stock must be/);
});

test('manual package checkout reserves package stock and restores it on release', async (t) => {
    const AffiliateProgramConfig = require('../models/AffiliateProgramConfig');
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const Product = require('../models/Product');
    const Order = require('../models/Order');
    const { createAffiliatePackageOrder, releaseReservedOrderStock } = require('../services/affiliateOrderService');
    const config = {
        featureEnabled: true, attributionWindowDays: 30, attributionMode: 'FIRST_CLICK',
        visitorUniquenessDays: 30, watchThresholdSeconds: 15, dailyCapMode: 'RESERVE_ON_RECEIPT',
        renewalMode: 'EXTEND_ACTIVE', qualifyingRenewalTier: 'SAME_TIER',
        rewardWindowStartConvention: 'ACTIVATION_INSTANT', commissionBasePolicy: 'OFFER_PRICE',
        partialRefundMode: 'PRO_RATA', payoutMinimum: 100, selfReferralPolicy: 'HOLD_RISK',
        affiliateAgreementVersion: 'v1', termsVersion: 'v1', privacyVersion: 'v1',
        supportConsentVersion: 'v1', referralConsentVersion: 'v1', kycConsentVersion: 'v1',
    };
    const packageRecord = {
        _id: new mongoose.Types.ObjectId(), code: 'GOLD', name: 'Gold', version: 1,
        stock: 1, durationMonths: 3, mrp: '9999', offerPrice: '9999', videoReward: '0',
        dailyReferralCap: 0, rewardWindowDays: 30, doctorSessionsPerMonth: 0,
        items: ['Fiber', 'Oil', 'Shots'].map((name) => ({
            manualItemId: new mongoose.Types.ObjectId(), quantity: 3, nameSnapshot: name, unitPriceSnapshot: '1111',
        })),
    };
    t.mock.method(AffiliateProgramConfig, 'findOne', () => ({ sort: () => ({ lean: async () => config }) }));
    t.mock.method(AffiliateUser, 'findById', async () => ({ accountStatus: 'ACTIVE' }));
    t.mock.method(AffiliatePackage, 'findOne', async () => packageRecord);
    t.mock.method(AffiliateProfile, 'findOne', async () => ({ status: 'PENDING_PAYMENT', riskStatus: 'CLEAR' }));
    t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (cb) => cb(), endSession: async () => {} }));
    let lookups = 0;
    t.mock.method(Order, 'findOne', () => ({ select: () => ++lookups % 2 ? Promise.resolve(null) : { session: async () => null } }));
    let stock = 1;
    t.mock.method(AffiliatePackage, 'findOneAndUpdate', async () => stock > 0 ? (stock--, packageRecord) : null);
    t.mock.method(AffiliatePackage, 'updateOne', async () => { stock++; return { matchedCount: 1 }; });
    t.mock.method(Product, 'findOneAndUpdate', () => { throw new Error('Manual package must not reserve catalogue stock'); });
    t.mock.method(Product, 'updateOne', () => { throw new Error('Manual package must not restore catalogue stock'); });
    let savedOrder;
    t.mock.method(Order, 'create', async (entries) => {
        const doc = new Order(entries[0]);
        await doc.validate();
        savedOrder = doc;
        return [doc];
    });
    t.mock.method(Order, 'findOneAndUpdate', async () => savedOrder);
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => entries);
    const address = { name: 'Customer', phone: '1234567890', address: 'Street', city: 'City', state: 'State', postalCode: '123456', country: 'India' };
    const order = await createAffiliatePackageOrder(new mongoose.Types.ObjectId(), packageRecord._id, address, 'test-key-123', {});
    assert.equal(stock, 0);
    assert.equal(order.totalPrice, 9999);
    assert.deepEqual(order.orderItems.map(({ name, qty }) => [name, qty]), [['Fiber', 3], ['Oil', 3], ['Shots', 3]]);
    await assert.rejects(createAffiliatePackageOrder(new mongoose.Types.ObjectId(), packageRecord._id, address, 'test-key-456', {}), /out of stock/);
    await releaseReservedOrderStock(order._id);
    assert.equal(stock, 1);
});

test('manual package stock adjustments reject invalid values and audit changes', async (t) => {
    const AffiliatePackage = require('../models/AffiliatePackage');
    const AffiliateAuditLog = require('../models/AffiliateAuditLog');
    const { adjustPackageStock } = require('../services/affiliateCatalogService');
    t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (cb) => cb(), endSession: async () => {} }));
    let stock = 2;
    t.mock.method(AffiliatePackage, 'findOneAndUpdate', async (filter, update) => {
        if (stock < filter.stock.$gte || stock > filter.stock.$lte) return null;
        stock += update.$inc.stock;
        return { _id: 'package', stock };
    });
    const audits = [];
    t.mock.method(AffiliateAuditLog, 'create', async (entries) => { audits.push(...entries); return entries; });
    assert.equal((await adjustPackageStock('package', 3, 'New stock', 'admin')).stock, 5);
    assert.equal((await adjustPackageStock('package', -4, 'Correction', 'admin')).stock, 1);
    await assert.rejects(adjustPackageStock('package', -2, 'Correction', 'admin'), /cannot be adjusted/);
    await assert.rejects(adjustPackageStock('package', 0, 'Correction', 'admin'), /non-zero whole number/);
    assert.equal(stock, 1);
    assert.deepEqual(audits.map((audit) => [audit.before.stock, audit.after.stock]), [[2, 5], [5, 1]]);
});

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
        assert.equal(layer.route.stack[0].handle, optionalVideoProtect);
    }

    let called = false;
    optionalVideoProtect({ headers: {}, cookies: {} }, {}, () => { called = true; });
    assert.equal(called, true);
});

test('video authentication accepts storefront sessions but not MFA setup tokens', async (t) => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'test-video-auth-secret';
    t.after(() => {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    });
    const customer = { _id: new mongoose.Types.ObjectId(), accountStatus: 'ACTIVE' };
    let lookups = 0;
    t.mock.method(User, 'findById', () => {
        lookups += 1;
        return { select: async () => customer };
    });
    const token = jwt.sign({ id: String(customer._id) }, process.env.JWT_SECRET);
    const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} };
    let called = false;
    await optionalVideoProtect(req, {}, () => { called = true; });
    assert.equal(called, true);
    assert.equal(req.user, customer);
    const setup = jwt.sign({ id: String(customer._id), purpose: 'privileged-mfa-setup' }, process.env.JWT_SECRET);
    const setupReq = { headers: { authorization: `Bearer ${setup}` }, cookies: {} };
    await optionalVideoProtect(setupReq, {}, () => {});
    assert.equal(setupReq.user, undefined);
    assert.equal(lookups, 1);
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
