/**
 * Shared server-side helper for starting a 14-day app trial.
 * Used by start-trial server actions across all app pages.
 * Single source of truth — TRIAL_DURATION_DAYS defined once here.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { WEBSITE_BUILDER_TRIAL } from '@/lib/apps/website-builder-trial';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { INVICTA_WORK_CREDIT_APP_SLUG } from '@/lib/invicta/credits';
import { ensureInvictaWorkspace } from '@/lib/invicta/provisioning';
import {
  INVICTA_TRIAL_HELD_STATUS,
  invictaHeldTrialWindow,
  invictaTrialLaunchPending,
} from '@/lib/invicta/trial-hold';

const TRIAL_DURATION_DAYS = 14;

export type StartTrialResult =
  | { status: 'started'; trialEndsAt: string }
  | { status: 'held'; trialStartsAt: string; trialEndsAt: string }
  | { status: 'exists' }
  | { status: 'unauthenticated' }
  | { status: 'error'; message: string };

export async function startAppTrial(
  userId: string,
  appSlug: string,
  authenticatedClient?: SupabaseClient<any>,
): Promise<StartTrialResult> {
  try {
    // Prefer the service-role client when available, but do not make a user's
    // own trial creation depend on privileged secret hydration. RLS explicitly
    // permits authenticated users to read/insert/update their own subscription.
    const admin = await getAdminClient();
    const db = admin ?? authenticatedClient ?? null;

    if (!db) {
      logger.error('[startAppTrial] no Supabase client available', undefined, { appSlug, userId });
      return { status: 'error', message: 'Trial service is temporarily unavailable' };
    }

    const { data: existing, error: existingError } = await db
      .from('user_app_subscriptions')
      .select('id, status, trial_ends_at')
      .eq('user_id', userId)
      .eq('app_slug', appSlug)
      .maybeSingle();

    if (existingError) {
      logger.error('[startAppTrial] lookup failed', undefined, {
        appSlug,
        userId,
        code: existingError.code,
        message: existingError.message,
      });
      return { status: 'error', message: existingError.message };
    }

    if (existing) {
      return { status: 'exists' };
    }

    const now = new Date();

    // Invicta pre-launch trial hold (Elizabeth's ruling, Dec 26, 2026):
    // before launch day a sign-up holds the customer's place WITHOUT
    // starting the trial clock — the row is recorded as 'trial_held'
    // with its period pre-set to the launch window, and the credit
    // grant + workspace provisioning are deferred to activation on
    // launch day (lib/invicta/trial-hold.ts). Other apps are unaffected.
    const holdInvictaTrial =
      appSlug === INVICTA_APP_SLUG && invictaTrialLaunchPending(now);
    const heldWindow = holdInvictaTrial ? invictaHeldTrialWindow() : null;

    const trialEndsAt = new Date(now);
    trialEndsAt.setDate(trialEndsAt.getDate() + TRIAL_DURATION_DAYS);

    const { error } = await db.from('user_app_subscriptions').insert({
      user_id: userId,
      app_slug: appSlug,
      plan: 'starter',
      status: heldWindow ? INVICTA_TRIAL_HELD_STATUS : 'trial',
      trial_ends_at: heldWindow ? heldWindow.endsAt : trialEndsAt.toISOString(),
      current_period_start: heldWindow ? heldWindow.startsAt : now.toISOString(),
      current_period_end: heldWindow ? heldWindow.endsAt : trialEndsAt.toISOString(),
    });

    if (error) {
      logger.error('[startAppTrial] insert failed', undefined, {
        appSlug,
        userId,
        code: error.code,
        message: error.message,
      });
      return { status: 'error', message: error.message };
    }

    if (heldWindow) {
      return {
        status: 'held',
        trialStartsAt: heldWindow.startsAt,
        trialEndsAt: heldWindow.endsAt,
      };
    }

    if (appSlug === 'website-builder') {
      const { error: walletError } = await db.rpc('ensure_app_trial_wallet', {
        p_user_id: userId,
        p_app_slug: appSlug,
        p_trial_credits: WEBSITE_BUILDER_TRIAL.credits,
      });
      if (walletError) {
        logger.warn('[startAppTrial] Website Builder credit wallet will initialize lazily', {
          appSlug,
          userId,
          message: walletError.message,
        });
      }
    }

    if (appSlug === INVICTA_APP_SLUG) {
      // The trial grant is ledger-backed: ensure_app_trial_wallet writes
      // the trial_grant ledger row with the wallet's first balance.
      const { error: walletError } = await db.rpc('ensure_app_trial_wallet', {
        p_user_id: userId,
        p_app_slug: appSlug,
        p_trial_credits: INVICTA_TRIAL.credits,
      });
      if (walletError) {
        logger.warn('[startAppTrial] Invicta credit wallet will initialize lazily', {
          appSlug,
          userId,
          message: walletError.message,
        });
      }
      // The Browser's own free trial (owner ruling, Dec 28, 2026): the
      // trial grant splits across the two purses — the work purse gets
      // its 5 work credits through the same ledger-backed wallet RPC,
      // under its own slug, so each purse is granted exactly once.
      const { error: workWalletError } = await db.rpc('ensure_app_trial_wallet', {
        p_user_id: userId,
        p_app_slug: INVICTA_WORK_CREDIT_APP_SLUG,
        p_trial_credits: INVICTA_TRIAL.workCredits,
      });
      if (workWalletError) {
        logger.warn('[startAppTrial] Invicta work-credit wallet will initialize lazily', {
          appSlug,
          userId,
          message: workWalletError.message,
        });
      }
      // Auto-provision the trial customer's OWN GitHub repo + Supabase
      // project in their connected accounts (strict isolation,
      // Dec 24, 2026). Best-effort + ledger-recorded: never throws, and
      // a missing connection simply leaves the workspace
      // 'pending_connection' until the customer connects and a later
      // ensure call advances it.
      await ensureInvictaWorkspace(db, userId, 'trial');
    }

    return { status: 'started', trialEndsAt: trialEndsAt.toISOString() };
  } catch (err) {
    logger.error('[startAppTrial] unexpected error', err instanceof Error ? err : undefined, { appSlug, userId });
    return { status: 'error', message: err instanceof Error ? err.message : 'Unexpected error starting trial' };
  }
}
