const mongoose = require('mongoose');
const dotenv = require('dotenv');
const AffiliatePackage = require('./models/AffiliatePackage');
const Product = require('./models/Product');
const User = require('./models/User');

dotenv.config();

const seedAffiliatePackages = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('Connected to DB');

        // Find or create admin user
        let admin = await User.findOne({ isAdmin: true });
        if (!admin) {
            console.log('No admin found. Creating admin user...');
            admin = new User({
                name: 'Super Admin',
                email: 'admin@ayurvapro.com',
                password: 'AdminPassword123!',
                phone: '0000000000',
                isAdmin: true,
            });
            await admin.save();
            console.log('Admin user created');
        }

        // Get or create sample Ayurveda products
        const products = await Product.find({}).limit(3);

        if (products.length === 0) {
            console.log('No products found. Please create products first.');
            console.log('Creating sample Ayurveda products...');

            const sampleProducts = [
                {
                    name: 'Ayuva Fiber',
                    description: 'Premium ayurvedic fiber supplement for digestive health',
                    price: 1999,
                    categoryId: 'health',
                    isActive: true,
                },
                {
                    name: 'Nabhi Oil',
                    description: 'Ayurvedic oil for navel wellness and overall health',
                    price: 1499,
                    categoryId: 'health',
                    isActive: true,
                },
                {
                    name: 'Ayuva Shots',
                    description: 'Concentrated ayurvedic wellness shots',
                    price: 1299,
                    categoryId: 'health',
                    isActive: true,
                },
            ];

            const createdProducts = await Product.insertMany(sampleProducts);
            console.log(`Created ${createdProducts.length} products`);
            createdProducts.forEach((p) => products.push(p));
        }

        if (products.length < 3) {
            console.warn(`Warning: Only ${products.length} products available. Silver and Gold packages need at least 3 products.`);
        }

        // Clear existing packages
        const deleteResult = await AffiliatePackage.deleteMany({});
        console.log(`Cleared ${deleteResult.deletedCount} existing packages`);

        // Define package configurations
        const packageConfigs = [
            {
                code: 'SILVER',
                name: 'Silver Package - 1 Month Wellness Starter',
                duration: 1,
                mrp: 5499,
                items: [
                    { product: products[0]._id, quantity: 1, name: 'Ayuva Fiber' },
                    { product: products[1]._id, quantity: 1, name: 'Nabhi Oil' },
                    { product: products[2]._id, quantity: 1, name: 'Ayuva Shots' },
                ],
                dailyReferralCap: 10,
                rewardWindowDays: 30,
                doctorSessionsPerMonth: 2,
                videoReward: 500,
                changeReason: 'Initial Silver package setup with 1-1-1 product slots',
            },
            {
                code: 'GOLD',
                name: 'Gold Package - 3 Month Wellness Combo',
                duration: 3,
                mrp: 11999,
                items: [
                    { product: products[0]._id, quantity: 3, name: 'Ayuva Fiber' },
                    { product: products[1]._id, quantity: 3, name: 'Nabhi Oil' },
                    { product: products[2]._id, quantity: 3, name: 'Ayuva Shots' },
                ],
                dailyReferralCap: 20,
                rewardWindowDays: 90,
                doctorSessionsPerMonth: 4,
                videoReward: 1500,
                changeReason: 'Initial Gold package setup with 3-3-3 product slots',
            },
        ];

        // Create packages
        for (const config of packageConfigs) {
            const items = config.items.map((item) => ({
                product: item.product,
                quantity: item.quantity,
                nameSnapshot: item.name,
                unitPriceSnapshot: products.find((p) => p._id.toString() === item.product.toString()).price,
            }));

            // Calculate offer price
            const offerPrice = items.reduce((total, item) => total + item.unitPriceSnapshot * item.quantity, 0);

            const packageRecord = new AffiliatePackage({
                code: config.code,
                name: config.name,
                version: 1,
                active: false,
                effectiveFrom: new Date(),
                effectiveTo: null,
                durationMonths: config.duration,
                mrp: config.mrp,
                offerPrice,
                videoReward: config.videoReward,
                dailyReferralCap: config.dailyReferralCap,
                rewardWindowDays: config.rewardWindowDays,
                doctorSessionsPerMonth: config.doctorSessionsPerMonth,
                items,
                changeReason: config.changeReason,
                createdBy: admin._id,
            });

            await packageRecord.save();
            console.log(`✅ Created ${config.code} package (v${packageRecord.version})`);
            console.log(`   - Products: ${config.items.map((p) => `${p.name} × ${p.quantity}`).join(', ')}`);
            console.log(`   - Offer Price: ₹${offerPrice}`);
            console.log(`   - MRP: ₹${config.mrp}`);
            console.log('');
        }

        console.log('✅ Affiliate packages seeded successfully!');
        console.log('');
        console.log('📋 Package Summary:');
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log('SILVER PACKAGE');
        console.log('  • Price: ₹2,999/-');
        console.log('  • Duration: 1 Month');
        console.log('  • Includes:');
        console.log('    - Ayuva Fiber × 1');
        console.log('    - Nabhi Oil × 1');
        console.log('    - Ayuva Shots × 1');
        console.log('  • Daily Referral Cap: 10');
        console.log('  • Doctor Sessions/Month: 2');
        console.log('  • Video Reward: ₹500');
        console.log('');
        console.log('GOLD PACKAGE');
        console.log('  • Price: ₹9,999/-');
        console.log('  • Duration: 3 Months');
        console.log('  • Includes:');
        console.log('    - Ayuva Fiber × 3');
        console.log('    - Nabhi Oil × 3');
        console.log('    - Ayuva Shots × 3');
        console.log('  • Daily Referral Cap: 20');
        console.log('  • Doctor Sessions/Month: 4');
        console.log('  • Video Reward: ₹1,500');
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log('');
        console.log('Next steps:');
        console.log('1. Go to Admin Dashboard > Affiliate Packages');
        console.log('2. Review the SILVER and GOLD package drafts');
        console.log('3. Click "Activate version" on each package to make them available');
        console.log('4. Affiliates will then see these packages in their dashboard');

        await mongoose.disconnect();
        process.exit(0);
    } catch (error) {
        console.error('❌ Error seeding packages:', error);
        await mongoose.disconnect();
        process.exit(1);
    }
};

seedAffiliatePackages();
