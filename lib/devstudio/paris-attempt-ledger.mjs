import {replaceActionKey} from './paris-edit-recovery.mjs';

/**
 * Attempt ledger for safeguard-refused PARIS planner edits (2026-12-10).
 *
 * The pre-existing loop guards (checkReplaceBudget, the barred-edit
 * registry) only cover edits that were EXECUTED and came back blocked
 * from the source applier (SOURCE_BLOCK_NOT_FOUND / ambiguous). An edit
 * refused by a safeguard — a protected path, a secret path, an invalid
 * path, a policy denial — never reached those guards: in the replace
 * branch readFile() threw "Repository path is not allowed" out of the
 * planner loop as a generic 500, and the task-level retry re-proposed
 * the same prohibited edit with no memory that it had ever been refused.
 *
 * This ledger is the missing memory, persisted in the repair checkpoint
 * alongside editHistory/barredEdits so it survives continuations and
 * rebases:
 *
 * - Every refused replace/create is recorded with its identity, target
 *   path, the safeguard's reason and its reason class (DENIED_PROTECTED,
 *   DENIED_SECRET, DENIED_INVALID, or a caller-supplied policy class).
 * - A repeat of the identical refused edit is never re-executed and
 *   never merely re-observed: the planner is redirected with a ROTATED
 *   strategy directive (see strategyRotationFor) that changes the edit
 *   approach, the file decomposition, or the tool path.
 * - After PROHIBITED_EDIT_ESCALATE_AFTER identical refusals are on the
 *   ledger, the next identical proposal hard-stops the repair with
 *   escalation (PARIS_PLANNER_PROHIBITED_EDIT_REPEAT) instead of
 *   consuming another turn.
 *
 * The ledger is advisory bookkeeping ONLY. It cannot allow, relax,
 * bypass, or reclassify anything: the caller still runs the safeguard
 * (blockedPathReason / write authority) on every action, and a recorded
 * refusal changes no verdict — it only changes what the planner is told
 * to try next and when the loop stops.
 */

/** Identical refused edits tolerated before escalation: the first two
 * refusals produce rotation directives; the third identical proposal
 * escalates. Mirrors the apply/redirect/stop shape of checkReplaceBudget. */
export const PROHIBITED_EDIT_ESCALATE_AFTER = 2;

const MAX_LEDGER_ENTRIES = 40;

/**
 * Identity of a write action for refusal purposes. Replace reuses the
 * edit-recovery budget identity (path + fully normalized old block;
 * replacement text is irrelevant — changing it cannot make a prohibited
 * path allowed). Create keys on path + content: re-creating the same
 * prohibited file with the same bytes is the same refused edit.
 */
export function attemptKey(action) {
  if (!action || typeof action.path !== 'string') return null;
  if (action.type === 'replace') return replaceActionKey(action);
  if (action.type === 'create') {
    if (typeof action.content !== 'string') return null;
    return 'create:' + JSON.stringify([action.path, action.content]);
  }
  return null;
}

export function initialAttemptLedger() {
  return {entries: []};
}

function sanitizedEntries(state) {
  const entries = Array.isArray(state?.entries) ? state.entries : [];
  const clean = [];
  for (const entry of entries) {
    if (!entry || typeof entry.key !== 'string' || typeof entry.path !== 'string' ||
        typeof entry.kind !== 'string') continue;
    clean.push({
      key: entry.key,
      kind: entry.kind,
      path: entry.path,
      reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 300) : '',
      reasonClass: typeof entry.reasonClass === 'string' ? entry.reasonClass.slice(0, 80) : 'POLICY_DENIED',
      ...(typeof entry.at === 'string' ? {at: entry.at} : {}),
    });
  }
  return clean.slice(-MAX_LEDGER_ENTRIES);
}

export function normalizeAttemptLedger(state) {
  return {entries: sanitizedEntries(state)};
}

function refusalsFor(state, key) {
  if (!key) return 0;
  return sanitizedEntries(state).filter(entry => entry.key === key).length;
}

/**
 * What to do with a write proposal, given the ledger: 'rotate' means the
 * caller refuses the edit (the safeguard's job) and redirects the
 * planner with the rotation directive for this repeat count; 'escalate'
 * means the identical edit has already been refused
 * PROHIBITED_EDIT_ESCALATE_AFTER times and the repair must hard-stop.
 * Non-write actions are 'not-a-write' and never ledger-gated.
 */
export function refusedAttemptDecision(state, action) {
  const key = attemptKey(action);
  if (!key) return {decision: 'not-a-write', key: null, prior: 0, strategy: null};
  const prior = refusalsFor(state, key);
  if (prior >= PROHIBITED_EDIT_ESCALATE_AFTER)
    return {decision: 'escalate', key, prior, strategy: null};
  return {decision: 'rotate', key, prior, strategy: strategyRotationFor(prior)};
}

/**
 * Rotated strategy directives. Each repeat count names a DIFFERENT
 * approach — never a weaker safeguard. Both directives state the
 * prohibition is final for that path; the repair must route around it
 * through allowed code, or stop for a separately reviewed change.
 */
export function strategyRotationFor(prior) {
  if (prior >= 1) {
    return 'STRATEGY ROTATION 2 (tool path): the prohibited path remains prohibited — do not edit it directly or indirectly. Change the tool path: edit an allowed caller, entry point, or wiring file that invokes the protected behavior, so the correction lands in allowed code. If no allowed caller can carry the change, complete as blocked and request a separately reviewed change to the protected path.';
  }
  return 'STRATEGY ROTATION 1 (decomposition): the prohibited path remains prohibited — the refusal is final and stands. Change the file decomposition: place the new logic in a new allowed file/module and keep the protected file untouched, wiring it in from allowed code only. Do not re-propose the refused edit in any form.';
}

export function recordRefusedAttempt(state, {action, reason, reasonClass, at} = {}) {
  const key = attemptKey(action);
  const base = normalizeAttemptLedger(state);
  if (!key) return base;
  return {
    entries: [...base.entries, {
      key,
      kind: action.type,
      path: action.path,
      reason: typeof reason === 'string' ? reason.slice(0, 300) : '',
      reasonClass: typeof reasonClass === 'string' ? reasonClass.slice(0, 80) : 'POLICY_DENIED',
      ...(typeof at === 'string' ? {at} : {}),
    }].slice(-MAX_LEDGER_ENTRIES),
  };
}

/** Prompt-facing summary: one row per distinct refused edit, with its
 * refusal count and reason class, so the planner can see its own ledger
 * instead of re-deriving a doomed edit from scratch each turn. */
export function summarizeRefusedAttempts(state) {
  const byKey = new Map();
  for (const entry of sanitizedEntries(state)) {
    const prior = byKey.get(entry.key);
    if (prior) prior.refusals += 1;
    else byKey.set(entry.key, {
      kind: entry.kind, path: entry.path,
      reasonClass: entry.reasonClass, refusals: 1,
    });
  }
  return [...byKey.values()];
}
