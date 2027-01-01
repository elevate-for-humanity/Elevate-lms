/**
 * Invicta trial hold — created under Elizabeth's ruling of Dec 26,
 * 2026 ("Hold trial starts until launch day") and released under her
 * ruling of Dec 27, 2026 ("Launch it now — trials start today,
 * pre-launch comes off").
 *
 * While Invicta was in pre-launch, a customer who signed up got their
 * place held, but their 14-day / 25-credit trial did NOT start ticking
 * at sign-up. The subscription row was recorded with status
 * 'trial_held', its period pre-set to the launch window (launch day
 * through launch + 14 days), and NO credit grant and NO workspace
 * provisioning happened yet — both are trial-start effects and belong
 * to the activation, not the hold.
 *
 * Launch day is December 27, 2026 (INVICTA_LAUNCH_AT). Activation is
 * lazy and idempotent: the first canonical access read on or after
 * launch day (activateInvictaTrialIfDue, called from
 * lib/invicta/access.ts) flips a held row to a live 'trial' with the
 * full 14 days, writes the 25-credit trial grant through the same
 * ledger-backed wallet RPC a normal trial start uses, and provisions
 * the customer's workspace — exactly the effects startAppTrial runs
 * for a post-launch trial start. Sign-ups on or after launch day
 * start live trials immediately and never pass through the held state.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { INVICTA_APP_SLUG } from './plans';
import { INVICTA_TRIAL } from './credit-policy';
import { INVICTA_WORK_CREDIT_APP_SLUG } from './credits';
import { ensureInvictaWorkspace } from './provisioning';

/** Launch day: December 27, 2026, 12:00 a.m. America/New_York (EST, UTC-5). */
export const INVICTA_LAUNCH_AT = new Date('2026-12-27T05:00:00.000Z');

/** Subscription status recorded for a pre-launch sign-up whose trial is held. */
export const INVICTA_TRIAL_HELD_STATUS = 'trial_held';

const DAY_MS = 24 * 60 * 60 * 1000;

export function invictaTrialLaunchPending(now: Date = new Date()): boolean {
  return now.getTime() < INVICTA_LAUNCH_AT.getTime();
}

/** The full trial window a held trial activates into on launch day. */
export function invictaHeldTrialWindow(): { startsAt: string; endsAt: string } {
  return {
    startsAt: INVICTA_LAUNCH_AT.toISOString(),
    endsAt: new Date(INVICTA_LAUNCH_AT.getTime() + INVICTA_TRIAL.days * DAY_MS).toISOString(),
  };
}

/**
 * Activate a held Invicta trial whose launch day has arrived.
 * Returns 'activated' when this call performed the activation, 'held'
 * when a hold exists but launch is still pending, and 'none' when the
 * user holds no pre-launch trial. Safe to call on every access read:
 * the status flip is guarded on the row still being 'trial_held', so
 * concurrent reads cannot double-activate, and the wallet RPC is
 * insert-on-conflict-do-nothing, so the grant lands exactly once.
 */
export async function activateInvictaTrialIfDue(
  userId: string,
  authenticatedClient?: SupabaseClient<any>,
): Promise<'activated' | 'held' | 'none'> {
  try {
    const admin = await getAdminClient();
    const db = admin ?? authenticatedClient ?? null;
    if (!db) return 'none';

    const { data: row, error } = await db
      .from('user_app_subscriptions')
      .select('id, status')
      .eq('user_id', userId)
      .eq('app_slug', INVICTA_APP_SLUG)
      .maybeSingle();
    if (error || !row) return 'none';
    if (row.status !== INVICTA_TRIAL_HELD_STATUS) return 'none';
    if (invictaTrialLaunchPending()) return 'held';

    const window = invictaHeldTrialWindow();
    const { data: updated, error: updateError } = await db
      .from('user_app_subscriptions')
      .update({
        status: 'trial',
        current_period_start: window.startsAt,
        current_period_end: window.endsAt,
        trial_ends_at: window.endsAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('status', INVICTA_TRIAL_HELD_STATUS)
      .select('id')
      .maybeSingle();

    if (updateError) {
      logger.error('[invictaTrialHold] activation update failed', undefined, {
        userId,
        code: updateError.code,
        message: updateError.message,
      });
      return 'held';
    }
    // Another read won the flip; its caller runs the grant/provisioning.
    if (!updated) return 'none';

    // The trial grant is ledger-backed, exactly as at a normal trial
    // start: ensure_app_trial_wallet writes the trial_grant ledger row
    // with the wallet's first balance.
    const { error: walletError } = await db.rpc('ensure_app_trial_wallet', {
      p_user_id: userId,
      p_app_slug: INVICTA_APP_SLUG,
      p_trial_credits: INVICTA_TRIAL.credits,
    });
    if (walletError) {
      logger.warn('[invictaTrialHold] Invicta credit wallet will initialize lazily', {
        userId,
        message: walletError.message,
      });
    }
    // The Browser's own free trial rides the same activation (owner
    // ruling, Dec 28, 2026): 5 work credits into the work purse,
    // granted exactly once by the same wallet RPC under its own slug.
    const { error: workWalletError } = await db.rpc('ensure_app_trial_wallet', {
      p_user_id: userId,
      p_app_slug: INVICTA_WORK_CREDIT_APP_SLUG,
      p_trial_credits: INVICTA_TRIAL.workCredits,
    });
    if (workWalletError) {
      logger.warn('[invictaTrialHold] Invicta work-credit wallet will initialize lazily', {
        userId,
        message: workWalletError.message,
      });
    }
    // Same best-effort auto-provisioning a normal trial start runs.
    await ensureInvictaWorkspace(db, userId, 'trial');
    return 'activated';
  } catch (err) {
    logger.error(
      '[invictaTrialHold] unexpected activation error',
      err instanceof Error ? err : undefined,
      { userId },
    );
    return 'none';
  }
}
