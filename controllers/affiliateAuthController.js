const asyncHandler = require('express-async-handler');
const jwt = require('jsonwebtoken');
const AffiliateUser = require('../models/AffiliateUser');
const AffiliateProfile = require('../models/AffiliateProfile');
const { startOtpVerification, checkOtpVerification } = require('../utils/twilioService');
const { publicCode } = require('../services/affiliateService');

const validPhone = (phone) => typeof phone === 'string' && /^\+[1-9]\d{7,14}$/.test(phone);

function issueAffiliateSession(user, res, isNewUser = false) {
    const token = jwt.sign(
        { id: user._id, aud: 'affiliate' },
        process.env.JWT_SECRET,
        { expiresIn: '30d' },
    );
    res.cookie('affiliate_jwt', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000,
    });
    return res.json({
        success: true,
        _id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        dateOfBirth: user.dateOfBirth,
        gender: user.gender,
        phoneVerifiedAt: user.phoneVerifiedAt,
        accountStatus: user.accountStatus,
        token,
        isNewUser,
    });
}

const sendOtp = asyncHandler(async (req, res) => {
    const { phone, requireExisting = false } = req.body;
    if (!validPhone(phone) || typeof requireExisting !== 'boolean') {
        res.status(400);
        throw new Error('Provide a valid phone number in international format.');
    }

    const user = await AffiliateUser.findOne({ phone }).select('_id');
    if (requireExisting && !user) {
        res.status(404);
        throw new Error('No Affiliate account was found for this phone number.');
    }
    if (!requireExisting && user) {
        res.status(409);
        throw new Error('An Affiliate account already exists for this phone number. Sign in instead.');
    }

    await startOtpVerification(phone);
    res.json({ success: true, message: 'Verification code sent.' });
});

const verifyOtp = asyncHandler(async (req, res) => {
    const { phone, otp, affiliateRegistration } = req.body;
    if (!validPhone(phone) || typeof otp !== 'string' || !/^\d{4,10}$/.test(otp)) {
        res.status(400);
        throw new Error('Provide a valid phone number and verification code.');
    }

    const verification = await checkOtpVerification(phone, otp);
    if (verification.data.status !== 'approved') {
        res.status(400);
        throw new Error('Invalid or expired verification code.');
    }

    const registrationProvided = Object.hasOwn(req.body, 'affiliateRegistration');
    if (registrationProvided && (!affiliateRegistration || typeof affiliateRegistration !== 'object' || Array.isArray(affiliateRegistration))) {
        res.status(400);
        throw new Error('Affiliate registration details are invalid.');
    }

    if (registrationProvided) {
        const { name, email, dateOfBirth, gender } = affiliateRegistration;
        const parsedDateOfBirth = new Date(dateOfBirth);
        if (typeof name !== 'string' || !name.trim()
            || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
            || !Number.isFinite(parsedDateOfBirth.getTime())
            || parsedDateOfBirth >= new Date()
            || !['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'].includes(gender)) {
            res.status(400);
            throw new Error('Complete the required name, email, date of birth, and gender fields.');
        }

        const normalizedEmail = email.trim().toLowerCase();
        if (await AffiliateUser.exists({ email: normalizedEmail })) {
            res.status(409);
            throw new Error('An Affiliate account already exists for this email address.');
        }
        if (await AffiliateUser.exists({ phone })) {
            res.status(409);
            throw new Error('An Affiliate account already exists for this phone number. Sign in instead.');
        }

        const user = await AffiliateUser.create({
            name: name.trim(),
            email: normalizedEmail,
            phone,
            dateOfBirth: parsedDateOfBirth,
            gender,
            phoneVerifiedAt: new Date(),
        });
        try {
            await AffiliateProfile.create({
                user: user._id,
                affiliateId: publicCode('AP'),
                referralCode: publicCode('REF'),
                status: 'PENDING_VERIFICATION',
                profile: { legalName: name.trim(), dateOfBirth: parsedDateOfBirth },
                phoneVerifiedAt: user.phoneVerifiedAt,
                riskStatus: 'PENDING',
            });
        } catch (error) {
            await AffiliateUser.deleteOne({ _id: user._id });
            throw error;
        }
        return issueAffiliateSession(user, res, true);
    }

    const user = await AffiliateUser.findOne({ phone });
    if (!user || (user.accountStatus && user.accountStatus !== 'ACTIVE')) {
        res.status(user ? 403 : 404);
        throw new Error(user ? 'This Affiliate account is not active.' : 'No Affiliate account was found for this phone number.');
    }
    user.phoneVerifiedAt = new Date();
    await user.save();
    return issueAffiliateSession(user, res);
});

const updateProfile = asyncHandler(async (req, res) => {
    const user = await AffiliateUser.findById(req.user._id);
    if (!user) {
        res.status(404);
        throw new Error('Affiliate account not found.');
    }

    const { name, email, dateOfBirth, gender } = req.body;
    if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
            res.status(400);
            throw new Error('Name cannot be empty.');
        }
        user.name = name.trim();
    }
    if (email !== undefined) {
        if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            res.status(400);
            throw new Error('Provide a valid email address.');
        }
        user.email = email.trim().toLowerCase();
    }
    if (dateOfBirth !== undefined) {
        const parsedDate = new Date(dateOfBirth);
        if (!Number.isFinite(parsedDate.getTime()) || parsedDate >= new Date()) {
            res.status(400);
            throw new Error('Provide a valid date of birth.');
        }
        user.dateOfBirth = parsedDate;
    }
    if (gender !== undefined) {
        if (!['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'].includes(gender)) {
            res.status(400);
            throw new Error('Provide a valid gender selection.');
        }
        user.gender = gender;
    }

    await user.save();
    res.json({
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        dateOfBirth: user.dateOfBirth,
        gender: user.gender,
    });
});

const logout = (req, res) => {
    res.cookie('affiliate_jwt', '', {
        httpOnly: true,
        expires: new Date(0),
        sameSite: 'strict',
        secure: process.env.NODE_ENV === 'production',
    });
    res.json({ success: true });
};

module.exports = { logout, sendOtp, updateProfile, verifyOtp };
