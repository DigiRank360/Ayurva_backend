const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const User = require('./models/User');
const AffiliateProfile = require('./models/AffiliateProfile');
const AffiliatePackage = require('./models/AffiliatePackage');

const generateReferralCode = () => {
  return 'AY' + Math.random().toString(36).substring(2, 8).toUpperCase();
};

const setupAffiliate = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('✓ Connected to MongoDB');

        // Find user
        let user = await User.findOne({ name: 'Ayodhya Gupta' });

        if (!user) {
            const allUsers = await User.find({}).limit(10);
            user = allUsers.find(u => u.name && u.name.toLowerCase().includes('ayodhya'));
            if (!user && allUsers.length > 0) {
                user = allUsers[0];
            }
        }

        if (!user) {
            console.log('❌ No user found!');
            await mongoose.disconnect();
            process.exit(1);
        }

        console.log(`✓ Found user: ${user.name} (${user.email})`);

        // Check if affiliate profile exists
        let profile = await AffiliateProfile.findOne({ user: user._id });

        if (!profile) {
            console.log('Creating affiliate profile...');
            const affiliateId = 'AFF' + user._id.toString().substring(0, 8).toUpperCase();
            const referralCode = generateReferralCode();
            
            profile = new AffiliateProfile({
                user: user._id,
                affiliateId,
                referralCode,
                status: 'PENDING_PAYMENT',
                riskStatus: 'CLEAR',
            });
            await profile.save();
            console.log('✓ Affiliate profile created');
            console.log(`  - Affiliate ID: ${affiliateId}`);
            console.log(`  - Referral Code: ${referralCode}`);
            console.log(`  - Status: PENDING_PAYMENT`);
            console.log(`  - Risk Status: CLEAR`);
        } else {
            console.log('✓ Affiliate profile exists');
            console.log(`  - Affiliate ID: ${profile.affiliateId}`);
            console.log(`  - Status: ${profile.status}`);
            console.log(`  - Risk Status: ${profile.riskStatus}`);
            
            // Update if needed
            if (profile.status !== 'PENDING_PAYMENT' || profile.riskStatus !== 'CLEAR') {
                profile.status = 'PENDING_PAYMENT';
                profile.riskStatus = 'CLEAR';
                await profile.save();
                console.log('✓ Profile updated');
            }
        }

        // Check packages
        let packages = await AffiliatePackage.find({});
        console.log(`\n✓ Found ${packages.length} affiliate packages`);

        if (packages.length === 0) {
            console.log('⚠️ No packages found! You need to seed them first.');
        } else {
            // Activate packages using updateMany
            const result = await AffiliatePackage.updateMany(
                { active: false },
                { $set: { active: true } }
            );
            if (result.modifiedCount > 0) {
                console.log(`✓ Activated ${result.modifiedCount} packages`);
            } else {
                console.log('✓ All packages already active');
            }
            
            // Show packages
            packages = await AffiliatePackage.find({});
            console.log('\nActive Packages:');
            for (const pkg of packages) {
                console.log(`  - ${pkg.code}: ₹${pkg.mrp || pkg.offerPrice} (${pkg.active ? 'Active' : 'Inactive'})`);
            }
        }

        console.log('\n✅ Setup complete! Affiliate can now see packages.');
        await mongoose.disconnect();
        process.exit(0);
    } catch (error) {
        console.error('❌ Error:', error.message);
        await mongoose.disconnect();
        process.exit(1);
    }
};

setupAffiliate();
