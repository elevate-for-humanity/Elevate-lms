// Time budget for one owned-CPU PARIS inference turn (#2515).
//
// PR #2708 (merged 2026-11-18) already did the cheap half of this fix: the
// Elevate provider request is capped at 270s (30s inside the 300s Cloud Run
// deadline) and HTTP 408/504 / abort / timeout errors are no longer retried
// by the shared AI resilience wrapper. What it did NOT do — and what still
// timed out turn 8 of repair ba7446c1 at 211,039 ms — is stop the planner
// from *starting* a turn whose prompt + completion cannot possibly finish
// inside the 210s inference budget. A timed-out turn burns the single CPU
// slot for the full 211s and writes nothing.
//
// This module estimates a turn before it is dispatched. If even the minimum
// useful completion allowance cannot fit, the caller must defer the turn
// (checkpoint preserved, 503) instead of starting it. It never truncates a
// turn's content to fit: a smaller cap is used only when it stays at or
// above MIN_USEFUL_COMPLETION_TOKENS; below that the turn is deferred.
//
// Calibration — read before tuning the rates:
// - The planning rates below (prefill 27.538 tok/s, decode 6.8096 tok/s)
//   are the Dec 9–23, 2026 measured production profile of the owned CPU
//   worker: paris_runtime_events ai.chat completions on the elevate
//   provider over that window averaged 54.4s at p50 51.1s, and the rates
//   reproduce that profile (re-verified against the live table on
//   Dec 27, 2026 — see the latency trace in the gate-train record). They
//   supersede the Nov 18, 2026 calibration (prefill ~13-14 tok/s,
//   decode 1-4 tok/s, PR #2708), which an earlier version of this
//   comment still described after the constants had been re-measured.
//   These are planning estimates, not guarantees: live verification must
//   measure real turn durations and tune via the env overrides.
// - Prompt tokens use the same conservative estimator as
//   elevateCompletionBudget (characters / 3 + 12 per message).
// - The 210s deadline is REPAIR_INFERENCE_TIMEOUT_MS, the same budget
//   retryRepairInference enforces per turn.

export const PARIS_CPU_PREFILL_TOKENS_PER_SEC = 27.53802784239552;
export const PARIS_CPU_DECODE_TOKENS_PER_SEC = 6.809623359731973;
// Smallest completion allowance that has actually completed on CPU:
// 384-token discovery turns finished in 25-59s (#2515). Below this, an
// edit-sized JSON action cannot be produced, so defer instead of shrinking.
export const MIN_USEFUL_COMPLETION_TOKENS = 384;
// Safety reserve held back from the hard inference deadline when a turn
// is budgeted. The clamp below used to size an admitted turn's estimate
// to exactly the 210s deadline — zero headroom — so any live shortfall
// against the planning rates let the generation reach the deadline, and
// an aborted turn is terminal by design (proof repair 1ef3e248 attempt
// 2, planner turn 3, 2026-11-28: one call consumed the whole window and
// was aborted at ~212s). Turns are therefore budgeted against the
// effective deadline (hard deadline minus this reserve); a turn that
// cannot fit inside it defers cleanly instead of starting a generation
// that cannot finish. The hard deadline itself is unchanged: it is
// REPAIR_INFERENCE_TIMEOUT_MS, enforced by retryRepairInference.
//
// 2026-12-11 (PARIS end-to-end): the 30s reserve still let an admitted
// turn outrun the deadline — proof repair a7e8d23d attempt 3, turn 8,
// aborted at duration_ms=210001 and surfaced as a terminal 503. Live
// throughput ran >=17% below the planning rates, which a 30s reserve on
// a 210s deadline (14%) cannot absorb. The base reserve is now 45s, and
// each inference strike (a deadline abort or a budget deferral in this
// repair) escalates it by 15s up to a 90s cap, persisted in the repair
// checkpoint: a later attempt is budgeted strictly safer than the one
// that failed, never as an identical repeat.
export const PARIS_TURN_SAFETY_RESERVE_MS = 45_000;
export const PARIS_TURN_RESERVE_STRIKE_MS = 15_000;
export const PARIS_TURN_RESERVE_MAX_MS = 90_000;
export const PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET = 'PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET';

/** Reserve for a repair that has already taken `strikes` inference
 * failures (deadline aborts / budget deferrals). Malformed strike
 * counts fail safe to the base reserve, never below it. */
export function parisTurnReserveMs(strikes = 0) {
  const count = Number.isSafeInteger(strikes) && strikes > 0 ? strikes : 0;
  return Math.min(
    PARIS_TURN_RESERVE_MAX_MS,
    PARIS_TURN_SAFETY_RESERVE_MS + count * PARIS_TURN_RESERVE_STRIKE_MS,
  );
}

function effectiveDeadlineMs(deadlineMs, reserveMs = PARIS_TURN_SAFETY_RESERVE_MS) {
  const reserve = Number.isFinite(reserveMs) && reserveMs > 0
    ? Math.min(reserveMs, PARIS_TURN_RESERVE_MAX_MS)
    : PARIS_TURN_SAFETY_RESERVE_MS;
  return deadlineMs - reserve;
}

function configuredRate(envName, fallback) {
  const configured = Number.parseFloat(process.env[envName] ?? '');
  if (!Number.isFinite(configured) || configured <= 0) return fallback;
  return configured;
}

export function cpuInferenceRates() {
  return {
    prefillTokensPerSec: configuredRate(
      'PARIS_CPU_PREFILL_TOKENS_PER_SEC',
      PARIS_CPU_PREFILL_TOKENS_PER_SEC,
    ),
    decodeTokensPerSec: configuredRate(
      'PARIS_CPU_DECODE_TOKENS_PER_SEC',
      PARIS_CPU_DECODE_TOKENS_PER_SEC,
    ),
  };
}

export function estimatePromptTokens(messages) {
  return (messages ?? []).reduce(
    (total, message) => total + Math.ceil(String(message?.content ?? '').length / 3) + 12,
    0,
  );
}

/** Estimated wall time (ms) for one CPU turn at the planning rates. */
export function estimateCpuTurnMs({ promptTokens, completionTokens, prefillTokensPerSec, decodeTokensPerSec }) {
  const rates = {
    prefillTokensPerSec: prefillTokensPerSec ?? cpuInferenceRates().prefillTokensPerSec,
    decodeTokensPerSec: decodeTokensPerSec ?? cpuInferenceRates().decodeTokensPerSec,
  };
  if (!Number.isFinite(promptTokens) || promptTokens < 0) throw Error('PARIS_TURN_PROMPT_TOKENS_REQUIRED');
  if (!Number.isFinite(completionTokens) || completionTokens <= 0) throw Error('PARIS_TURN_COMPLETION_TOKENS_REQUIRED');
  const prefillMs = (promptTokens / rates.prefillTokensPerSec) * 1000;
  const decodeMs = (completionTokens / rates.decodeTokensPerSec) * 1000;
  return Math.ceil(prefillMs + decodeMs);
}

/**
 * The largest prompt (tokens) a CPU turn may carry and still be admitted
 * under `deadlineMs` while reserving `completionTokens` of decode time at
 * the planning rates. This inverts budgetRepairTurn's admission predicate
 * (estimated time with the minimum useful completion <= the effective
 * deadline, i.e. `deadlineMs` minus PARIS_TURN_SAFETY_RESERVE_MS) so the
 * message budgeting in repair-inference-budget.mjs can cap admitted
 * prompts at exactly the boundary the time guard will enforce — one
 * source of truth for both budgets. Rates resolve through
 * cpuInferenceRates(), so recalibrating the env overrides after a
 * capacity change moves both budgets together.
 */
export function maxPromptTokensForDeadline({
  deadlineMs = 210_000,
  completionTokens = MIN_USEFUL_COMPLETION_TOKENS,
  reserveMs,
  prefillTokensPerSec,
  decodeTokensPerSec,
} = {}) {
  const rates = {
    prefillTokensPerSec: prefillTokensPerSec ?? cpuInferenceRates().prefillTokensPerSec,
    decodeTokensPerSec: decodeTokensPerSec ?? cpuInferenceRates().decodeTokensPerSec,
  };
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0) throw Error('PARIS_TURN_DEADLINE_REQUIRED');
  if (!Number.isFinite(completionTokens) || completionTokens <= 0) throw Error('PARIS_TURN_COMPLETION_TOKENS_REQUIRED');
  const decodeMs = (completionTokens / rates.decodeTokensPerSec) * 1000;
  const budgetMs = effectiveDeadlineMs(deadlineMs, reserveMs);
  if (decodeMs >= budgetMs) return 0;
  return Math.floor(((budgetMs - decodeMs) / 1000) * rates.prefillTokensPerSec);
}

/**
 * Budget one CPU turn against `deadlineMs` (default REPAIR_INFERENCE_TIMEOUT_MS).
 * The turn is budgeted against the effective deadline — `deadlineMs`
 * minus PARIS_TURN_SAFETY_RESERVE_MS — so an admitted turn's estimate
 * always leaves headroom under the hard deadline the retry layer
 * enforces. Returns { fits, estimatedMs, promptTokens, maxCompletionTokens, reason }.
 * - fits: the turn may start; maxCompletionTokens is the allowance to use
 *   (the requested allowance, clamped down only to what fits, never below
 *   MIN_USEFUL_COMPLETION_TOKENS).
 * - !fits: even the minimum useful allowance exceeds the effective
 *   deadline; the caller must defer (checkpoint + 503), never start the
 *   inference call.
 * Non-CPU tiers always fit: this budget is for the owned CPU worker only.
 */
export function budgetRepairTurn({ messages, maxTokens, deadlineMs = 210_000, tier = 'cpu', reserveMs }) {
  if (tier === 'gpu') return { fits: true, estimatedMs: 0, promptTokens: 0, maxCompletionTokens: maxTokens, reason: null };
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0) throw Error('PARIS_TURN_DEADLINE_REQUIRED');
  const promptTokens = estimatePromptTokens(messages);
  const rates = cpuInferenceRates();
  const prefillMs = (promptTokens / rates.prefillTokensPerSec) * 1000;
  const budgetMs = effectiveDeadlineMs(deadlineMs, reserveMs);
  const minMs = estimateCpuTurnMs({ promptTokens, completionTokens: MIN_USEFUL_COMPLETION_TOKENS, ...rates });
  if (minMs > budgetMs) {
    return {
      fits: false,
      estimatedMs: minMs,
      promptTokens,
      maxCompletionTokens: 0,
      reason: PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET,
    };
  }
  const remainingMs = budgetMs - prefillMs;
  const fitsTokens = Math.floor((remainingMs / 1000) * rates.decodeTokensPerSec);
  const maxCompletionTokens = Math.max(
    MIN_USEFUL_COMPLETION_TOKENS,
    Math.min(maxTokens, fitsTokens),
  );
  return {
    fits: true,
    estimatedMs: estimateCpuTurnMs({ promptTokens, completionTokens: maxCompletionTokens, ...rates }),
    promptTokens,
    maxCompletionTokens,
    reason: null,
  };
}
