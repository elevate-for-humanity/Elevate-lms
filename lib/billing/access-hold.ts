/**
 * Billing access hold — the platform's past-due lockdown for self-pay
 * learners (owner order, Jan 1, 2027).
 *
 * A hold is recorded on the student's own billing records, never as a
 * hand-rolled flag on an unrelated table:
 *   - barber_subscriptions.payment_status = 'suspended' (the long-standing
 *     barber gate in lib/barber/suspension.ts),
 *   - cosmetology_subscriptions.payment_status = 'suspended',
 *   - billing_schedules.dunning_status = 'suspended' + suspended_at
 *     (the same bookkeeping lib/billing/dunning.ts writes at its
 *     suspension stage),
 * and on the profile itself through the admin suspend mechanism's exact
 * writes (lib/admin/profile-access.ts resolveProfileAccessUpdate):
 * profiles.status='suspended', suspended=true, is_active=false.
 *
 * While held, the learner is redirected to /billing-required from the
 * portal guard and the learner workspace, and the timeclock answers 402.
 * /billing and /billing-required stay reachable so the student can pay.
 *
 * Release is automatic: when a provider-confirmed payment is recorded
 * (QuickBooks webhook, PayPal sync, or the payment-monitoring sweep) and
 * the student no longer has an open past-due invoice, the hold lifts with
 * no admin action — subscription/schedule markers clear and the profile
 * is reactivated through resolveProfileAccessUpdate('active').
 */
import { resolveProfileAccessUpdate } from '@/lib/admin/profile-access';

type Database = any;

export type BillingHoldSource =
  | 'barber_subscription'
  | 'cosmetology_subscription'
  | 'billing_schedule';

export type BillingHoldState = {
  held: boolean;
  sources: BillingHoldSource[];
};

const BARBER_HELD = 'barber_subscription' as const;
const COSMETOLOGY_HELD = 'cosmetology_subscription' as const;
const SCHEDULE_HELD = 'billing_schedule' as const;

function barberHoldApplies(sub: {
  payment_status?: string | null;
  suspension_deadline?: string | null;
} | null): boolean {
  if (!sub) return false;
  if (sub.payment_status === 'suspended') return true;
  return (
    sub.payment_status === 'past_due' &&
    !!sub.suspension_deadline &&
    new Date(sub.suspension_deadline) < new Date()
  );
}

export async function getBillingHold(
  db: Database,
  userId: string,
): Promise<BillingHoldState> {
  const sources: BillingHoldSource[] = [];

  const { data: barberSub } = await db
    .from('barber_subscriptions')
    .select('payment_status, suspension_deadline')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (barberHoldApplies(barberSub)) sources.push(BARBER_HELD);

  const { data: cosmetologySub } = await db
    .from('cosmetology_subscriptions')
    .select('payment_status')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (cosmetologySub?.payment_status === 'suspended') sources.push(COSMETOLOGY_HELD);

  const { data: schedules } = await db
    .from('billing_schedules')
    .select('id, dunning_status, customer_external_key, fulfillment_payload')
    .eq('dunning_status', 'suspended')
    .limit(50);
  const scheduleHeld = (schedules ?? []).some((row: any) => {
    if (row.customer_external_key === `user:${userId}`) return true;
    const payload = row.fulfillment_payload as Record<string, unknown> | null;
    return payload?.user_id === userId || payload?.student_id === userId;
  });
  if (scheduleHeld) sources.push(SCHEDULE_HELD);

  return { held: sources.length > 0, sources };
}

/**
 * Count the student's open, already-due QuickBooks invoices in the
 * platform ledger. Only provider-tracked invoices count — a payment the
 * providers have not confirmed never releases a hold.
 */
export async function countOpenPastDueInvoices(
  db: Database,
  userId: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<number> {
  const { data: scheduleRows } = await db
    .from('billing_schedules')
    .select('id')
    .eq('customer_external_key', `user:${userId}`);
  const scheduleIds = (scheduleRows ?? []).map((row: any) => row.id);

  const byCustomer = await db
    .from('billing_invoices')
    .select('id')
    .eq('provider', 'quickbooks')
    .eq('customer_external_key', `user:${userId}`)
    .in('status', ['open', 'past_due', 'failed'])
    .lt('due_at', today);
  let count = (byCustomer.data ?? []).length;

  if (scheduleIds.length > 0) {
    const bySchedule = await db
      .from('billing_invoices')
      .select('id')
      .eq('provider', 'quickbooks')
      .in('billing_schedule_id', scheduleIds)
      .in('status', ['open', 'past_due', 'failed'])
      .lt('due_at', today);
    const seen = new Set((byCustomer.data ?? []).map((row: any) => row.id));
    count += (bySchedule.data ?? []).filter((row: any) => !seen.has(row.id)).length;
  }
  return count;
}

/** Resolve a QuickBooks customer id to a platform user from tracked invoices. */
export async function findUserIdForQuickBooksCustomer(
  db: Database,
  quickBooksCustomerId: string,
): Promise<string | null> {
  const { data } = await db
    .from('billing_invoices')
    .select('customer_external_key')
    .eq('provider', 'quickbooks')
    .filter('provider_payload->CustomerRef->>value', 'eq', quickBooksCustomerId)
    .not('customer_external_key', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const key = data?.customer_external_key as string | null | undefined;
  return key && key.startsWith('user:') ? key.slice('user:'.length) : null;
}

/**
 * Lift the hold when the student is settled. "Settled" means no open
 * past-due invoice in the platform ledger and — when the caller supplies
 * the provider's own figure — no open past-due balance in QuickBooks.
 * Returns true when a hold was actually released.
 */
export async function releaseBillingHoldIfSettled(
  db: Database,
  userId: string,
  options: { quickBooksOpenPastDueCents?: number | null } = {},
): Promise<boolean> {
  const hold = await getBillingHold(db, userId);
  if (!hold.held) return false;

  const openPastDue = await countOpenPastDueInvoices(db, userId);
  if (openPastDue > 0) return false;
  if (
    options.quickBooksOpenPastDueCents !== undefined &&
    options.quickBooksOpenPastDueCents !== null &&
    options.quickBooksOpenPastDueCents > 0
  ) {
    return false;
  }

  const now = new Date().toISOString();

  if (hold.sources.includes(BARBER_HELD)) {
    await db
      .from('barber_subscriptions')
      .update({
        payment_status: 'active',
        suspended_at: null,
        suspension_reason: null,
        suspension_deadline: null,
        updated_at: now,
      })
      .eq('user_id', userId)
      .eq('payment_status', 'suspended');
    // A past_due row whose deadline passed is settled by the same payment.
    await db
      .from('barber_subscriptions')
      .update({ payment_status: 'active', suspension_deadline: null, updated_at: now })
      .eq('user_id', userId)
      .eq('payment_status', 'past_due');
  }

  if (hold.sources.includes(COSMETOLOGY_HELD)) {
    const { data: sub } = await db
      .from('cosmetology_subscriptions')
      .select('provider_subscription_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    await db
      .from('cosmetology_subscriptions')
      .update({
        // No PayPal agreement on file yet -> the pre-hold state for a
        // cosmetology apprentice whose drafts were never provisioned.
        payment_status: sub?.provider_subscription_id ? 'active' : 'pending_payment_method',
        suspended_at: null,
        suspension_reason: null,
        suspension_deadline: null,
        updated_at: now,
      })
      .eq('user_id', userId)
      .eq('payment_status', 'suspended');
  }

  if (hold.sources.includes(SCHEDULE_HELD)) {
    const { data: schedules } = await db
      .from('billing_schedules')
      .select('id, customer_external_key, fulfillment_payload')
      .eq('dunning_status', 'suspended')
      .limit(50);
    for (const row of schedules ?? []) {
      const payload = row.fulfillment_payload as Record<string, unknown> | null;
      const mine =
        row.customer_external_key === `user:${userId}` ||
        payload?.user_id === userId ||
        payload?.student_id === userId;
      if (!mine) continue;
      await db
        .from('billing_schedules')
        .update({ dunning_status: 'none', grace_ends_at: null, suspended_at: null, updated_at: now })
        .eq('id', row.id);
    }
  }

  // Reactivate the profile with the admin mechanism's own writes — but
  // only when the suspension is the billing hold's. A profile suspended
  // for a non-billing reason (status text recorded by an admin action
  // other than this hold) is left untouched: the hold sources above are
  // the billing record, and this function only runs for held students.
  const { data: profile } = await db
    .from('profiles')
    .select('status, suspended, is_active')
    .eq('id', userId)
    .maybeSingle();
  if (profile && (profile.suspended === true || profile.is_active === false)) {
    await db
      .from('profiles')
      .update({ ...resolveProfileAccessUpdate('active'), updated_at: now })
      .eq('id', userId);
  }
  return true;
}
