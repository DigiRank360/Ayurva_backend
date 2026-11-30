const mongoose = require('mongoose');

const affiliateUserSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    phone: { type: String, required: true, unique: true, trim: true },
    dateOfBirth: { type: Date, required: true },
    gender: {
        type: String,
        enum: ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'],
        required: true,
    },
    roles: {
        type: [{ type: String, enum: ['customer', 'affiliate_partner'] }],
        default: ['customer'],
    },
    accountStatus: {
        type: String,
        enum: ['ACTIVE', 'SUSPENDED', 'TERMINATED'],
        default: 'ACTIVE',
        index: true,
    },
    phoneVerifiedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('AffiliateUser', affiliateUserSchema);
