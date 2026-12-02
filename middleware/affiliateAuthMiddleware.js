const jwt = require('jsonwebtoken');
const AffiliateUser = require('../models/AffiliateUser');
const { getRequestToken, protect } = require('./authMiddleware');

function getAffiliateToken(req) {
    const bearerToken = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    return bearerToken || req.cookies?.affiliate_jwt;
}

const protectAffiliate = async (req, res, next) => {
    const token = getAffiliateToken(req);
    if (!token) return res.status(401).json({ message: 'Not authorized, no Affiliate token.' });
    if (!process.env.JWT_SECRET) return next(new Error('JWT_SECRET is not configured.'));

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.aud !== 'affiliate') {
            return res.status(401).json({ message: 'Not authorized for the Affiliate portal.' });
        }
        const user = await AffiliateUser.findById(decoded.id).select('-__v');
        if (!user || user.accountStatus !== 'ACTIVE') {
            return res.status(403).json({ message: 'This Affiliate account is not active.' });
        }
        req.user = user;
        req.auth = decoded;
        return next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Not authorized, Affiliate token failed.' });
        }
        return next(error);
    }
};

const optionalAffiliateProtect = async (req, res, next) => {
    const token = getAffiliateToken(req);
    if (!token) return next();
    if (!process.env.JWT_SECRET) return next(new Error('JWT_SECRET is not configured.'));

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.aud !== 'affiliate') {
            // For optional auth, skip on invalid audience instead of rejecting
            return next();
        }
        const user = await AffiliateUser.findById(decoded.id).select('-__v');
        if (!user || user.accountStatus !== 'ACTIVE') {
            // For optional auth, skip on inactive user instead of rejecting
            return next();
        }
        req.user = user;
        req.auth = decoded;
        return next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            // For optional auth, skip on token errors instead of rejecting
            return next();
        }
        return next(error);
    }
};

const protectAffiliateOrAdmin = async (req, res, next) => {
    const token = getAffiliateToken(req) || getRequestToken(req);
    if (!token) return res.status(401).json({ message: 'Not authorized, no token.' });

    if (!process.env.JWT_SECRET) return next(new Error('JWT_SECRET is not configured.'));
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Not authorized, token failed.' });
        }
        return next(error);
    }
    if (decoded.aud !== 'affiliate') return protect(req, res, next);

    try {
        const user = await AffiliateUser.findById(decoded.id).select('-__v');
        if (!user || user.accountStatus !== 'ACTIVE') {
            return res.status(403).json({ message: 'This Affiliate account is not active.' });
        }
        req.user = user;
        req.auth = decoded;
        return next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Not authorized, Affiliate token failed.' });
        }
        return next(error);
    }
};

module.exports = { getAffiliateToken, optionalAffiliateProtect, protectAffiliate, protectAffiliateOrAdmin };
