import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminClient } from '@/lib/supabase/admin';

/**
 * Owner-granted app access (app_access_grants): a standing grant of an app
 * to a person, keyed by email, recorded by the platform owner as part of a
 * customer package (first use: Legacy 83 Business, Elizabeth's ruling,
 * Dec 27, 2026 — the full Website Builder editor is part of her package).
 *
 * The grant exists before the person has a platform account. It takes
 * effect the first time a signed-in user whose profile email matches the
 * grant passes the app's access gate: the gate materializes the grant into
 * the platform's normal per-user subscription row (user_app_subscriptions,
 * the same table startAppTrial and billing fulfillment write), with
 * status 'active', no payment-provider id, and the grant's plan and
 * period. Nothing about billing is recorded or implied — the row is an
 * access record, and revoking access is deleting the grant (future
 * materializations stop) plus the materialized row.
 *
 * Reads/writes use the service-role admin client: the grants table is
 * RLS-closed, and a customer must never be able to read or write grants
 * with their own session.
 */
export async function materializeAppAccessGrant(
  userId: string,
  appSlug: string,
): Promise<Record<string, any> | null> {
  const db: SupabaseClient<any> | null = await getAdminClient();
  if (!db) return null;

  const { data: profile } = await db
    .from('profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle();
  const email = (profile?.email || '').trim().toLowerCase();
  if (!email) return null;

  const { data: grant } = await db
    .from('app_access_grants')
    .select('plan, current_period_end')
    .eq('email', email)
    .eq('app_slug', appSlug)
    .eq('status', 'active')
    .maybeSingle();
  if (!grant) return null;

  const now = new Date();
  const periodEnd = grant.current_period_end
    ? new Date(grant.current_period_end)
    : new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

  const { data: inserted, error } = await db
    .from('user_app_subscriptions')
    .insert({
      user_id: userId,
      app_slug: appSlug,
      plan: grant.plan || 'starter',
      status: 'active',
      current_period_start: now.toISOString(),
      current_period_end: periodEnd.toISOString(),
    })
    .select('*')
    .single();
  if (!error && inserted) return inserted;

  // A concurrent gate pass may have materialized the row first; the
  // existing row is the answer either way.
  const { data: existing } = await db
    .from('user_app_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .eq('app_slug', appSlug)
    .maybeSingle();
  return existing ?? null;
}
