const express = require('express');
const controller = require('../controllers/affiliateController');
const authController = require('../controllers/affiliateAuthController');
const paymentController = require('../controllers/affiliatePaymentController');
const { protect, optionalVideoProtect } = require('../middleware/authMiddleware');
const { protectAffiliate, protectAffiliateOrAdmin } = require('../middleware/affiliateAuthMiddleware');
const { optionalProtect, requireAffiliateRoles } = require('../middleware/affiliateAuthorization');
const uploadKycDocuments = require('../middleware/kycUploadMiddleware');
const { authLimiter, uploadLimiter } = require('../middleware/rateLimitMiddleware');

const router = express.Router();
const customerOrPartner = requireAffiliateRoles('customer', 'affiliate_partner');
const partner = requireAffiliateRoles('affiliate_partner');
const finance = requireAffiliateRoles('finance_operator', 'super_admin');
const affiliateManager = requireAffiliateRoles('affiliate_manager', 'super_admin');

router.post('/auth/send-otp', authLimiter, authController.sendOtp);
router.post('/auth/verify-otp', authLimiter, authController.verifyOtp);
router.post('/auth/logout', authController.logout);
router.put('/auth/profile', protectAffiliate, authController.updateProfile);

router.get('/public-packages', controller.getPublicPackages);
router.get('/packages', protectAffiliate, customerOrPartner, controller.getPackages);
router.get('/referral-policy', controller.referralPolicy);
router.post('/referrals/:token/visit', optionalProtect, controller.trackReferral);
router.post('/payment/create-order', protectAffiliate, customerOrPartner, paymentController.createPaymentOrder);
router.post('/payment/verify', protectAffiliate, customerOrPartner, paymentController.verifyPayment);

router.post('/enroll', protectAffiliate, customerOrPartner, controller.enroll);
router.post('/packages/orders', protectAffiliate, customerOrPartner, controller.createPackageOrder);
router.get('/profile/status', protectAffiliate, customerOrPartner, controller.profileStatus);
router.get('/portal-settings', protectAffiliate, customerOrPartner, controller.portalSettings);
router.get('/profile', protectAffiliate, partner, controller.getProfile);
router.patch('/profile', protectAffiliate, partner, controller.updateProfile);
router.get('/dashboard', protectAffiliate, partner, controller.dashboard);
router.get('/activity', protectAffiliate, partner, controller.activity);
router.post('/links', protectAffiliate, partner, controller.createLink);
router.post('/consents', protectAffiliate, customerOrPartner, controller.consent);
router.get('/notifications', protectAffiliate, customerOrPartner, controller.listNotifications);
router.patch('/notifications/:notificationId/read', protectAffiliate, customerOrPartner, controller.markNotificationRead);
router.post('/videos/:token/start', optionalVideoProtect, controller.startVideo);
router.post('/videos/progress', optionalVideoProtect, controller.recordVideoProgress);
router.get('/videos/:token', controller.getReferralVideo);
router.get('/video-campaigns', protectAffiliate, partner, controller.listVideoCampaigns);

router.get('/kyc/status', protectAffiliate, partner, controller.kycStatus);
router.post('/kyc', protectAffiliate, partner, uploadLimiter, uploadKycDocuments, controller.submitKyc);
router.get('/payout-method', protectAffiliate, partner, controller.payoutMethod);
router.put('/payout-method', protectAffiliate, partner, controller.setPayoutMethod);
router.post('/payouts', protectAffiliate, partner, controller.requestPayout);
router.get('/payouts', protectAffiliate, partner, controller.myPayouts);

router.post('/support/sessions', protectAffiliate, customerOrPartner, controller.scheduleSupportSession);
router.get('/support/sessions', protectAffiliateOrAdmin, requireAffiliateRoles(
    'doctor', 'support_agent', 'affiliate_manager', 'super_admin', 'customer', 'affiliate_partner',
), controller.listSupportSessions);
router.patch('/support/sessions/:sessionId/assignment', protect, affiliateManager, controller.assignSupportSession);
router.patch('/support/sessions/:sessionId/outcome', protect, requireAffiliateRoles('doctor', 'support_agent'), controller.updateSupportOutcome);
router.get('/support/sessions/:sessionId/notes', protect, requireAffiliateRoles('doctor'), controller.doctorNotes);

router.get('/admin/commissions', protect, requireAffiliateRoles('finance_operator', 'affiliate_manager', 'super_admin'), controller.listCommissionQueue);
router.post('/admin/commissions/:commissionId/review', protect, requireAffiliateRoles('finance_operator', 'affiliate_manager', 'super_admin'), controller.reviewCommission);
router.post('/admin/video-rewards/:eventId/review', protect, affiliateManager, controller.reviewVideoReward);
router.get('/admin/video-rewards', protect, affiliateManager, controller.listVideoRewardQueue);
router.get('/admin/payouts', protect, finance, controller.listPayoutQueue);
router.post('/admin/payouts/:payoutId/review', protect, finance, controller.reviewPayout);
router.post('/admin/payouts/:payoutId/process', protect, finance, controller.processPayout);
router.post('/admin/payouts/:payoutId/settle', protect, finance, controller.settlePayout);
router.get('/admin/payout-methods', protect, finance, controller.listPayoutMethodQueue);
router.post('/admin/payout-methods/:methodId/review', protect, finance, controller.reviewPayoutMethod);
router.get('/admin/kyc', protect, finance, controller.listKycApplications);
router.get('/admin/kyc/:applicationId', protect, finance, controller.getKycApplication);
router.post('/admin/kyc/:applicationId/review', protect, finance, controller.reviewKyc);
router.get('/admin/kyc/documents/:documentId', protect, finance, controller.downloadKycDocument);
router.get('/admin/config', protect, affiliateManager, controller.getAdminConfig);
router.get('/admin/config/versions', protect, affiliateManager, controller.listConfigVersions);
router.post('/admin/config/drafts', protect, affiliateManager, controller.createConfigDraft);
router.patch('/admin/config/drafts/:configId', protect, affiliateManager, controller.updateConfigDraft);
router.post('/admin/config/:configId/activate', protect, affiliateManager, controller.activateConfig);
router.put('/admin/users/:userId/roles', protect, requireAffiliateRoles('super_admin'), controller.assignUserRoles);
router.get('/admin/packages', protect, affiliateManager, controller.listAdminPackages);
router.post('/admin/packages', protect, affiliateManager, controller.createPackageDraft);
router.post('/admin/packages/quick', protect, affiliateManager, controller.createQuickPackageDraft);
router.post('/admin/packages/:packageId/activate', protect, affiliateManager, controller.activatePackage);
router.post('/admin/packages/:packageId/deactivate', protect, affiliateManager, controller.deactivatePackage);
router.post('/admin/packages/:packageId/stock', protect, affiliateManager, controller.adjustPackageStock);
router.get('/admin/profiles/risk-review', protect, affiliateManager, controller.listRiskReviewProfiles);
router.post('/admin/profiles/:profileId/risk-review', protect, affiliateManager, controller.reviewAffiliateRisk);
router.get('/admin/commission-rules', protect, finance, controller.listCommissionRules);
router.post('/admin/commission-rules', protect, finance, controller.createCommissionRule);
router.post('/admin/commission-rules/:ruleId/activate', protect, finance, controller.activateCommissionRule);
router.get('/admin/reports/commissions.csv', protect, finance, controller.commissionsCsv);
router.get('/admin/reports/payouts.csv', protect, finance, controller.payoutsCsv);
router.get('/admin/campaigns', protect, affiliateManager, controller.listCampaigns);
router.post('/admin/campaigns', protect, affiliateManager, controller.createCampaign);
router.patch('/admin/campaigns/:campaignId', protect, affiliateManager, controller.updateCampaign);
router.post('/admin/campaigns/:campaignId/activate', protect, affiliateManager, controller.activateCampaign);

module.exports = router;
