import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { InvictaAccess } from './access';
import { INVICTA_TERMINAL_RUN_STATUSES } from './live-feed';
import { getInvictaPlan } from './plans';

/**
 * Invicta parallel sessions.
 *
 * A session is one of the customer's studio runs that has not reached
 * a terminal state. The plan catalog governs how many may run at
 * once — limits.parallel_sessions: Personal 1, Pro 3, Business 10
 * (public.subscription_plans, read by lib/invicta/plans.ts; nothing
 * is hardcoded here except the trial fallback). Parallel sessions may
 * each carry a different environment and a different model: the
 * environment/model are per-run records, so two live sessions never
 * have to share a stack.
 *
 * Trials hold no paid plan row limits of their own; a trial session
 * limit of 1 mirrors the Personal catalog limit (the tier a trial
 * converts into), and is named here rather than buried.
 */
export const INVICTA_TRIAL_PARALLEL_SESSIONS = 1;

const TERMINAL_LIST = [...INVICTA_TERMINAL_RUN_STATUSES];

export async function countActiveInvictaSessions(
  db: SupabaseClient<any>,
  userId: string,
): Promise<number> {
  const { data, error } = await db
    .from('studio_runs')
    .select('id')
    .eq('user_id', userId)
    .not('status', 'in', `(${TERMINAL_LIST.join(',')})`);
  if (error) {
    throw new Error(`Invicta session count could not be loaded: ${error.message}`);
  }
  return (data ?? []).length;
}

/**
 * The customer's parallel-session limit: the catalog limit of their
 * plan; null means unlimited (platform admins, who operate the
 * platform itself and are not metered — the job gate's rule).
 */
export async function getInvictaSessionLimit(
  db: SupabaseClient<any>,
  access: InvictaAccess,
): Promise<number | null> {
  if (access.isAdmin) return null;
  if (access.status === 'trial') return INVICTA_TRIAL_PARALLEL_SESSIONS;
  const plan = await getInvictaPlan(db, access.plan);
  if (plan?.parallelSessions != null && Number.isInteger(plan.parallelSessions) && plan.parallelSessions > 0) return plan.parallelSessions;
  throw new Error('Invicta session limit could not be verified');
}

export interface InvictaSessionCapacity {
  allowed: boolean;
  active: number;
  limit: number | null;
}

export async function checkInvictaSessionCapacity(
  db: SupabaseClient<any>,
  userId: string,
  access: InvictaAccess,
): Promise<InvictaSessionCapacity> {
  const [active, limit] = await Promise.all([
    countActiveInvictaSessions(db, userId),
    getInvictaSessionLimit(db, access),
  ]);
  return {
    allowed: limit === null || active < limit,
    active,
    limit,
  };
}
