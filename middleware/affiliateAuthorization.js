const ROLE_NAMES = [
    'customer',
    'affiliate_partner',
    'support_agent',
    'doctor',
    'finance_operator',
    'affiliate_manager',
    'super_admin',
];

function requireAffiliateRoles(...allowedRoles) {
    return (req, res, next) => {
        const roles = new Set(req.user?.roles || []);
        if (req.user?.isAdmin) roles.add('super_admin');

        const matchedRole = allowedRoles.find((role) => roles.has(role));
        if (!req.user || !matchedRole) {
            return res.status(403).json({ message: 'You do not have permission to perform this action.' });
        }
        if (!['customer', 'affiliate_partner'].includes(matchedRole) && req.auth?.mfaVerified !== true) {
            return res.status(403).json({ message: 'Privileged access requires a verified MFA session.' });
        }
        return next();
    };
}

function optionalProtect(req, res, next) {
    return require('./affiliateAuthMiddleware').optionalAffiliateProtect(req, res, next);
}

module.exports = { ROLE_NAMES, optionalProtect, requireAffiliateRoles };
