require('dotenv').config();
const { connectDB } = require('../src/db');
const { PremiumPlan, Subscription, Payment } = require('../src/models');

const TEST_PLAN_IDS_TO_REMOVE = [
  'plan_weekend_warrior_pass_1795065726249',
  'plan_weekend_warrior_pass_1795066509906',
  'plan_weekend_warrior_pass_1795069218999',
  'plan_weekend_warrior_pass_1795071574821',
  'plan_sync_verification_special_pass_1795068227355',
  'plan_sync_verification_special_pass_1795068315605',
  'plan_sync_verification_special_pass_1795068382361',
  'plan_sync_verification_special_pass_1795068771845',
  'plan_sync_verification_special_pass_1795069088989',
  'plan_sync_verification_special_pass_1795069233571',
  'plan_sync_verification_special_pass_1795071593398'
];

const PRESERVED_PRODUCTION_IDS = [
  'plan_basic',
  'plan_standard',
  'plan_premium',
  'plan_weekend_warrior_pass_1795064525247',
  'plan_test_series_1795071616692'
];

async function runCleanup() {
  try {
    await connectDB();
    console.log('[Cleanup] Starting safe MongoDB plan catalogue cleanup...');

    // 1. Safety verification
    for (const testId of TEST_PLAN_IDS_TO_REMOVE) {
      if (PRESERVED_PRODUCTION_IDS.includes(testId)) {
        throw new Error(`CRITICAL: Attempting to remove preserved production plan: ${testId}`);
      }
      const subCount = await Subscription.countDocuments({ planId: testId });
      const payCount = await Payment.countDocuments({ planId: testId });
      if (subCount > 0 || payCount > 0) {
        throw new Error(`CRITICAL: Plan ${testId} has ${subCount} subscriptions and ${payCount} payments! Aborting!`);
      }
    }

    // 2. Perform deletion of confirmed test records
    const deleteResult = await PremiumPlan.deleteMany({ id: { $in: TEST_PLAN_IDS_TO_REMOVE } });
    console.log(`[Cleanup] Successfully removed ${deleteResult.deletedCount} confirmed test records.`);

    // 3. Reset plan_basic if modified by earlier tests
    await PremiumPlan.updateOne(
      { id: 'plan_basic' },
      { $set: { amount: 99900, durationDays: 30, isActive: true } }
    );
    await PremiumPlan.updateOne(
      { id: 'plan_standard' },
      { $set: { amount: 199900, durationDays: 180, isActive: true } }
    );
    await PremiumPlan.updateOne(
      { id: 'plan_premium' },
      { $set: { amount: 299900, durationDays: 365, isActive: true } }
    );

    // 4. Verify remaining plans
    const remainingPlans = await PremiumPlan.find().sort({ amount: 1 }).lean();
    console.log(`\n[Cleanup] Total remaining plans in MongoDB: ${remainingPlans.length}`);
    for (const p of remainingPlans) {
      const subs = await Subscription.countDocuments({ planId: p.id });
      const pays = await Payment.countDocuments({ planId: p.id });
      console.log(`- ${p.id}: "${p.name}" | ₹${p.amount / 100} | ${p.durationDays}d | Active: ${p.isActive} | Subs: ${subs} | Pays: ${pays}`);
    }

    console.log('\n[Cleanup] Plan catalogue successfully cleaned and established!');
  } catch (err) {
    console.error('[Cleanup ERROR]:', err);
    process.exit(1);
  } finally {
    process.exit(0);
  }
}

runCleanup();
