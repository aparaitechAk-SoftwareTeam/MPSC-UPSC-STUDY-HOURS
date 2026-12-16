require('dotenv').config();
const { connectDB } = require('../src/db');
const { PremiumPlan, Subscription, Payment } = require('../src/models');

async function inspectDoc() {
  await connectDB();
  const plan = await PremiumPlan.findOne({ id: 'plan_weekend_warrior_pass_1795064525247' }).lean();
  console.log('PLAN DOC:', JSON.stringify(plan, null, 2));

  const sub = await Subscription.findOne({ planId: 'plan_weekend_warrior_pass_1795064525247' }).lean();
  console.log('SUB DOC:', JSON.stringify(sub, null, 2));

  const pay = await Payment.findOne({ planId: 'plan_weekend_warrior_pass_1795064525247' }).lean();
  console.log('PAY DOC:', JSON.stringify(pay, null, 2));

  process.exit(0);
}

inspectDoc();
