import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Invicta per-action customer permissions (Dec 27, 2026) — the
 * customer's own Allow / Ask / Deny for the classes of action Invicta
 * can take for them, in the spirit of the permission surface a
 * personal agent offers its user.
 *
 * Storage is public.invicta_customer_permissions (migration
 * 20261227170000), one row per (customer, action) the customer has
 * personally set. A missing row means the catalog default below —
 * and every default preserves the behavior the product already had
 * before this control existed, so the table only ever records the
 * customer's own tightening or loosening.
 *
 * Semantics at the enforcement points:
 *   allow — proceed.
 *   deny  — refuse, with the refusal named (never a silent no-op).
 *   ask   — in an interactive request, the caller must carry an
 *           explicit confirmation or the action is refused with
 *           PERMISSION_CONFIRMATION_REQUIRED; in an automated
 *           context (a schedule firing, a background retrieval) ask
 *           behaves as deny, because there is nobody to ask — the
 *           refusal is recorded either way.
 *
 * Every read and write is scoped to the caller's own user id; routes
 * pass the session user's id, never client input.
 */

export type InvictaPermissionMode = 'allow' | 'ask' | 'deny';

export interface InvictaPermissionAction {
  key: string;
  label: string;
  description: string;
  defaultMode: InvictaPermissionMode;
}

export const INVICTA_PERMISSION_ACTIONS: InvictaPermissionAction[] = [
  {
    key: 'jobs.studio',
    label: 'Studio jobs',
    description: 'Jobs that plan, build, and verify work in your connected workspace.',
    defaultMode: 'allow',
  },
  {
    key: 'jobs.browser',
    label: 'Browser jobs',
    description:
      'Jobs that drive a browser for you. On the look-only tier they only read pages — they never submit, publish, delete, or sign in. Doing work (signing in, filling in and submitting forms) is the separate control below.',
    defaultMode: 'allow',
  },
  {
    key: 'jobs.browser.transact',
    label: 'Browser jobs that do work',
    description:
      'Do-work browser jobs: under your instruction they can sign in with a login from your vault, fill in forms, and submit them on the sites you name. A purchase or payment step always stops for your own confirmation of that step, whatever this is set to — Invicta never finishes a payment on its own.',
    defaultMode: 'ask',
  },
  {
    key: 'schedules.fire',
    label: 'Scheduled work',
    description: 'Your schedules starting jobs and posting digests on their own, while you are away.',
    defaultMode: 'allow',
  },
  {
    key: 'memory.use',
    label: 'Use my memory',
    description: 'Invicta carrying what it remembers about you into its answers.',
    defaultMode: 'allow',
  },
  {
    key: 'connections.connect',
    label: 'Connect accounts',
    description: 'Connecting or reconnecting an account (GitHub, Supabase, and future connections).',
    defaultMode: 'allow',
  },
  {
    key: 'vault.use',
    label: 'Use my vault in jobs',
    description:
      'A job using a login or key from your vault. Off and Ask both mean a job never touches your vault without you confirming it for that job.',
    defaultMode: 'ask',
  },
];

export const INVICTA_PERMISSION_KEYS = INVICTA_PERMISSION_ACTIONS.map((action) => action.key);

export function isInvictaPermissionKey(value: unknown): value is string {
  return typeof value === 'string' && INVICTA_PERMISSION_KEYS.includes(value);
}

export function isInvictaPermissionMode(value: unknown): value is InvictaPermissionMode {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

export function permissionAction(key: string): InvictaPermissionAction {
  const action = INVICTA_PERMISSION_ACTIONS.find((candidate) => candidate.key === key);
  if (!action) throw new Error(`Unknown Invicta permission action: ${key}`);
  return action;
}

/** The effective mode for one action: the customer's row wins; absence = catalog default. */
export function resolveInvictaPermissionMode(
  stored: Partial<Record<string, InvictaPermissionMode>>,
  key: string,
): InvictaPermissionMode {
  const mode = stored[key];
  return isInvictaPermissionMode(mode) ? mode : permissionAction(key).defaultMode;
}

export type InvictaPermissionMap = Record<string, InvictaPermissionMode>;

export async function getInvictaPermissions(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaPermissionMap> {
  const { data, error } = await db
    .from('invicta_customer_permissions')
    .select('action_key, mode')
    .eq('user_id', userId);
  if (error) {
    throw new Error(`Invicta permissions could not be loaded: ${error.message}`);
  }
  const stored: Partial<Record<string, InvictaPermissionMode>> = {};
  for (const row of (data ?? []) as Array<{ action_key: string; mode: string }>) {
    if (isInvictaPermissionKey(row.action_key) && isInvictaPermissionMode(row.mode)) {
      stored[row.action_key] = row.mode;
    }
  }
  const resolved: InvictaPermissionMap = {};
  for (const action of INVICTA_PERMISSION_ACTIONS) {
    resolved[action.key] = resolveInvictaPermissionMode(stored, action.key);
  }
  return resolved;
}

export async function getInvictaPermission(
  db: SupabaseClient<any>,
  userId: string,
  key: string,
): Promise<InvictaPermissionMode> {
  const permissions = await getInvictaPermissions(db, userId);
  return permissions[key] ?? permissionAction(key).defaultMode;
}

export interface InvictaPermissionDecision {
  allowed: boolean;
  mode: InvictaPermissionMode;
  /** Set when the refusal is an unmet Ask: the caller may retry with an explicit confirmation. */
  confirmationRequired: boolean;
}

/**
 * The one decision function every enforcement point calls.
 * `confirmed` is the interactive caller's explicit confirmation for
 * this action; `interactive` is false for automated contexts
 * (schedules, background work), where Ask cannot be honored and so
 * refuses — recorded by the caller, never silently.
 */
export function decideInvictaPermission(
  mode: InvictaPermissionMode,
  opts: { confirmed?: boolean; interactive?: boolean } = {},
): InvictaPermissionDecision {
  if (mode === 'allow') return { allowed: true, mode, confirmationRequired: false };
  if (mode === 'deny') return { allowed: false, mode, confirmationRequired: false };
  // mode === 'ask'
  if (opts.interactive && opts.confirmed) {
    return { allowed: true, mode, confirmationRequired: false };
  }
  return { allowed: false, mode, confirmationRequired: Boolean(opts.interactive) };
}

/**
 * The browser-tier gate (Dec 27, 2026) — the one decision the jobs
 * door makes for a browser job, composed from the customer's modes:
 *
 *   - every browser job answers to `jobs.browser` first (the door
 *     this control has always been);
 *   - the do-work tier additionally answers to
 *     `jobs.browser.transact`, whose catalog default is Ask — so a
 *     transacting job asks before it runs unless the customer has
 *     personally set Allow or Never;
 *   - a job that names a vault login additionally answers to
 *     `vault.use` (default Ask) for that use.
 *
 * A Deny anywhere refuses, with the refusing action named. An unmet
 * Ask refuses with `confirmationRequired` and a prompt that names
 * what the job will do, so the surface can ask in place and resubmit
 * with `confirmed: true` — one confirmation answers every pending
 * Ask on that submission, because the prompt named all of them.
 *
 * Purchases and payments are NOT governed here at all: no mode in
 * this catalog can pre-authorize them. The executor parks at the
 * payment step for the customer's own per-step confirmation,
 * whatever any permission says (see customer-browser-executor.ts).
 */
export interface InvictaBrowserTierGateInput {
  tier: 'browse' | 'work';
  browserMode: InvictaPermissionMode;
  transactMode: InvictaPermissionMode;
  vaultMode: InvictaPermissionMode;
  hasVaultItem: boolean;
  confirmed?: boolean;
  interactive?: boolean;
}

export interface InvictaBrowserTierGateDecision {
  allowed: boolean;
  /** The action whose Deny refused the job, when one did. */
  blockedBy?: string;
  /** True when the refusal is an unmet Ask the caller may confirm and resubmit. */
  confirmationRequired: boolean;
  /** The customer-facing words for the refusal / confirmation prompt. */
  prompt: string;
}

export function decideInvictaBrowserTier(
  input: InvictaBrowserTierGateInput,
): InvictaBrowserTierGateDecision {
  const opts = { confirmed: input.confirmed, interactive: input.interactive };
  const browser = decideInvictaPermission(input.browserMode, opts);
  if (!browser.allowed) {
    if (browser.confirmationRequired) {
      return {
        allowed: false,
        confirmationRequired: true,
        prompt: 'Your permissions ask you to confirm this kind of job first. Confirm to run it.',
      };
    }
    return {
      allowed: false,
      blockedBy: 'jobs.browser',
      confirmationRequired: false,
      prompt:
        'Your permissions block browser jobs. Change it in Settings, under Permissions, if you want Invicta to run them.',
    };
  }
  if (input.tier === 'work') {
    const transact = decideInvictaPermission(input.transactMode, opts);
    if (!transact.allowed && !transact.confirmationRequired) {
      return {
        allowed: false,
        blockedBy: 'jobs.browser.transact',
        confirmationRequired: false,
        prompt:
          'Your permissions block browser jobs that do work — signing in and submitting forms. Change "Browser jobs that do work" in Settings, under Permissions, if you want Invicta to run them.',
      };
    }
    const vault = input.hasVaultItem
      ? decideInvictaPermission(input.vaultMode, opts)
      : null;
    if (vault && !vault.allowed && !vault.confirmationRequired) {
      return {
        allowed: false,
        blockedBy: 'vault.use',
        confirmationRequired: false,
        prompt:
          'Your permissions block jobs from using your vault. Change "Use my vault in jobs" in Settings, under Permissions, if you want this job to sign in.',
      };
    }
    if ((transact && !transact.allowed) || (vault && !vault.allowed)) {
      // At least one Ask is unmet (a Deny would have returned above).
      // One prompt names everything the job will do, so the single
      // confirmation the surface collects answers all of them.
      const parts = [
        'This browser job will do work for you: it can fill in forms and submit them on the sites you named',
      ];
      if (input.hasVaultItem) {
        parts.push('and sign in with the vault login you picked, if a sign-in is needed');
      }
      parts.push(
        'A purchase or payment step always stops for your own confirmation of that step. Confirm to run it.',
      );
      return { allowed: false, confirmationRequired: true, prompt: parts.join(' ') };
    }
  }
  return { allowed: true, confirmationRequired: false, prompt: '' };
}

/** Validate an untrusted permissions patch (route input). Throws a customer-safe Error. */
export function validateInvictaPermissionsPatch(
  input: Record<string, unknown>,
): Array<{ actionKey: string; mode: InvictaPermissionMode }> {
  const patch: Array<{ actionKey: string; mode: InvictaPermissionMode }> = [];
  for (const [key, value] of Object.entries(input)) {
    if (!isInvictaPermissionKey(key)) {
      throw new Error(`Unknown permission: ${key}.`);
    }
    if (!isInvictaPermissionMode(value)) {
      throw new Error(`Permission ${key} must be allow, ask, or deny.`);
    }
    patch.push({ actionKey: key, mode: value });
  }
  if (patch.length === 0) {
    throw new Error('No permissions were provided.');
  }
  return patch;
}

export async function setInvictaPermissions(
  db: SupabaseClient<any>,
  userId: string,
  patch: Array<{ actionKey: string; mode: InvictaPermissionMode }>,
): Promise<InvictaPermissionMap> {
  const now = new Date().toISOString();
  const rows = patch.map(({ actionKey, mode }) => ({
    user_id: userId,
    action_key: actionKey,
    mode,
    updated_at: now,
  }));
  const { error } = await db
    .from('invicta_customer_permissions')
    .upsert(rows, { onConflict: 'user_id,action_key' });
  if (error) {
    throw new Error(`Invicta permissions could not be saved: ${error.message}`);
  }
  return getInvictaPermissions(db, userId);
}
