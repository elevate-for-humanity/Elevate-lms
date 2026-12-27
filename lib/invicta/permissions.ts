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
      'Jobs that drive a browser to look at pages for you. Browser jobs never buy, submit, publish, delete, or sign in — those actions are always off, whatever this is set to.',
    defaultMode: 'allow',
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
