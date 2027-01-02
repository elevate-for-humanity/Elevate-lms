import { cronHandler } from '@/lib/api/cron-handler';
import { runInvictaWeeklyReplenish } from '@/lib/invicta/replenish';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/cron/invicta-weekly-replenish — the weekly credit replenish for
 * Pro and Business Invicta subscriptions (owner rulings, Dec 28, 2026;
 * lib/invicta/replenish.ts). The Cron Scheduler workflow calls this
 * daily: each account's own subscription anchor decides whether its
 * week has turned, and the ledger idempotency key makes a week pay
 * exactly once, so a daily call is safe and every account is paid
 * within a day of its week turning.
 */
const handler = cronHandler('invicta-weekly-replenish', async (db) => {
  const summary = await runInvictaWeeklyReplenish(db, new Date());
  return { ...summary };
});

export const GET = handler;
export const POST = handler;
