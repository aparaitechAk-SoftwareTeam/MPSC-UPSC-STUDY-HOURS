require('dotenv').config();
const { connectDB } = require('../src/db');
const { PremiumPlan, Subscription, Payment } = require('../src/models');

async function inspect() {
  try {
    await connectDB();
    const plans = await PremiumPlan.find({}).lean();
    console.log(`TOTAL PLANS FOUND: ${plans.length}`);
    for (const p of plans) {
      const subCount = await Subscription.countDocuments({ planId: p.id });
      const payCount = await Payment.countDocuments({ planId: p.id });
      console.log(JSON.stringify({
        id: p.id,
        name: p.name,
        amount: p.amount,
        durationDays: p.durationDays,
        category: p.category,
        tag: p.tag,
        isActive: p.isActive,
        subscribers: subCount,
        payments: payCount
      }, null, 2));
    }
  } catch (err) {
    console.error('Inspection failed:', err);
  } finally {
    process.exit(0);
  }
}

inspect();
