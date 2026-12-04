
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler'); // Need to install this or use try-catch
const User = require('../models/User');

function getRequestToken(req) {
    const authorization = req.headers.authorization;
    const bearerToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    return bearerToken || req.cookies?.jwt;
}

const protect = async (req, res, next) => {
    const token = getRequestToken(req);

    if (token) {
        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            if (decoded.aud === 'affiliate') {
                return res.status(401).json({ message: 'Affiliate credentials cannot access this resource.' });
            }

            req.user = await User.findById(decoded.id).select('-password');
            req.auth = decoded;
            if (!req.user || (req.user.accountStatus && req.user.accountStatus !== 'ACTIVE')) {
                return res.status(403).json({ message: 'This account is not active.' });
            }
            if (decoded.purpose === 'privileged-mfa-setup'
                && !['/mfa/setup', '/mfa/confirm'].includes(req.path)) {
                return res.status(403).json({ message: 'MFA setup credentials cannot access this resource.' });
            }

            next();
        } catch (error) {
            console.error(error);
            res.status(401);
            res.json({ message: 'Not authorized, token failed' });
        }
    } else {
        res.status(401);
        res.json({ message: 'Not authorized, no token' });
    }
};

const optionalVideoProtect = async (req, res, next) => {
    const token = getRequestToken(req);
    if (!token) return require('./affiliateAuthMiddleware').optionalAffiliateProtect(req, res, next);
    if (!process.env.JWT_SECRET) return next(new Error('JWT_SECRET is not configured.'));
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return next();
        return next(error);
    }
    if (decoded.aud === 'affiliate') return require('./affiliateAuthMiddleware').optionalAffiliateProtect(req, res, next);
    if (decoded.aud || decoded.purpose || !decoded.id) return next();
    try {
        const user = await User.findById(decoded.id).select('-password');
        if (user && (!user.accountStatus || user.accountStatus === 'ACTIVE')) {
            req.user = user;
            req.auth = decoded;
        }
        return next();
    } catch (error) {
        return next(error);
    }
};

const requireMfaSetup = (req, res, next) => {
    if (req.auth?.purpose !== 'privileged-mfa-setup'
        || req.user.mfaEnabled
        || !(req.user.isAdmin || (req.user.roles || []).some((role) => !['customer', 'affiliate_partner'].includes(role)))) {
        return res.status(403).json({ message: 'A valid privileged MFA setup session is required.' });
    }
    next();
};

const admin = (req, res, next) => {
    if (req.user && req.user.isAdmin) {
        next();
    } else {
        res.status(401);
        res.json({ message: 'Not authorized as an admin' });
    }
};

module.exports = { protect, optionalVideoProtect, requireMfaSetup, admin, getRequestToken };
