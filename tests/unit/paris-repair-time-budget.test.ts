import { expect, it } from 'vitest';
import {
  budgetRepairTurn,
  estimateCpuTurnMs,
  estimatePromptTokens,
  maxPromptTokensForDeadline,
  parisTurnReserveMs,
  PARIS_TURN_SAFETY_RESERVE_MS,
  MIN_USEFUL_COMPLETION_TOKENS,
  PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET,
} from '@/lib/devstudio/repair-inference-time-budget.mjs';
import { elevateRequestTimeoutMs } from '@/lib/ai/providers/elevate';

// PR2 (#2515): PR #2708 (merged 2026-11-18) capped the provider request at
// 270s and stopped retrying 408/504/aborts. What remained was starting
// turns that cannot finish inside the 210s budget — turn 8 of repair
// ba7446c1 aborted at 211,039 ms with zero writes. These tests pin the
// estimator that now defers such turns before dispatch.

it('keeps the provider timeout budget the estimator plans against', () => {
  delete process.env.ELEVATE_LLM_TIMEOUT_MS;
  expect(elevateRequestTimeoutMs()).toBe(210_000);
  process.env.ELEVATE_LLM_TIMEOUT_MS = '900000';
  expect(elevateRequestTimeoutMs()).toBe(270_000);
  process.env.ELEVATE_LLM_TIMEOUT_MS = '1000';
  expect(elevateRequestTimeoutMs()).toBe(30_000);
  delete process.env.ELEVATE_LLM_TIMEOUT_MS;
});

it('estimates a small CPU turn inside the 210s budget, clamping the allowance to what fits', () => {
  const messages = [
    { role: 'system', content: 'Rules. '.repeat(100) },
    { role: 'user', content: JSON.stringify({ task: 'Fix the defect.', observations: ['READ lib/a.ts: exact source'] }) },
  ];
  const promptTokens = estimatePromptTokens(messages);
  expect(promptTokens).toBeGreaterThan(0);
  const result = budgetRepairTurn({ messages, maxTokens: 1536 });
  expect(result.fits).toBe(true);
  expect(result.reason).toBeNull();
  // 1536 tokens at the 4 tok/s planning decode rate alone needs 384s, so
  // the full allowance can never fit a 210s turn; the estimator clamps
  // it to the remaining time (still above the 384-token minimum).
  expect(result.maxCompletionTokens).toBeGreaterThanOrEqual(MIN_USEFUL_COMPLETION_TOKENS);
  expect(result.maxCompletionTokens).toBeLessThan(1536);
  expect(result.estimatedMs).toBeLessThanOrEqual(210_000);
  // Sanity: estimate math — prefill at 27.53802784239552 tok/s, decode
  // at 6.809623359731973 tok/s (measured at the production 8 CPU spec).
  expect(estimateCpuTurnMs({ promptTokens: 1300, completionTokens: 400 })).toBe(
    Math.ceil((1300 / 27.53802784239552 + 400 / 6.809623359731973) * 1000),
  );
});

it('defers a turn whose prompt alone cannot fit, instead of burning the CPU slot', () => {
  const messages = [
    { role: 'system', content: 'Rules. '.repeat(400) },
    { role: 'user', content: JSON.stringify({ task: 'Fix the defect.', observations: ['READ lib/a.ts: ' + 'exact source '.repeat(2000)] }) },
  ];
  const result = budgetRepairTurn({ messages, maxTokens: 1536 });
  expect(result.fits).toBe(false);
  expect(result.reason).toBe(PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET);
  expect(result.maxCompletionTokens).toBe(0);
  expect(result.estimatedMs).toBeGreaterThan(210_000);
});

it('clamps the allowance to what fits, never below the minimum useful size', () => {
  // Prompt ~1300 tokens: prefill ~100s, leaving ~110s -> ~440 tokens at
  // 4 tok/s, which is above the 384-token minimum, so the turn fits with
  // a reduced allowance instead of the full 1536.
  const prompt = 'x'.repeat(1300 * 3);
  const messages = [{ role: 'system', content: prompt }, { role: 'user', content: '{}' }];
  const result = budgetRepairTurn({ messages, maxTokens: 1536 });
  expect(result.fits).toBe(true);
  expect(result.maxCompletionTokens).toBeGreaterThanOrEqual(MIN_USEFUL_COMPLETION_TOKENS);
  expect(result.maxCompletionTokens).toBeLessThan(1536);
  expect(result.estimatedMs).toBeLessThanOrEqual(210_000);
});

it('does not budget non-CPU tiers', () => {
  const messages = [{ role: 'user', content: 'x'.repeat(100_000) }];
  const result = budgetRepairTurn({ messages, maxTokens: 2400, tier: 'gpu' });
  expect(result.fits).toBe(true);
  expect(result.maxCompletionTokens).toBe(2400);
});

it('rejects invalid budgets instead of guessing', () => {
  expect(() => budgetRepairTurn({ messages: [], maxTokens: 1536, deadlineMs: 0 })).toThrow('PARIS_TURN_DEADLINE_REQUIRED');
  expect(() => estimateCpuTurnMs({ promptTokens: -1, completionTokens: 100 })).toThrow('PARIS_TURN_PROMPT_TOKENS_REQUIRED');
  expect(() => estimateCpuTurnMs({ promptTokens: 100, completionTokens: 0 })).toThrow('PARIS_TURN_COMPLETION_TOKENS_REQUIRED');
});

it('derives the admitted prompt ceiling from the same budget the guard enforces', () => {
  // Planning rates: prefill 27.53802784239552 tok/s, decode
  // 6.809623359731973 tok/s. Turns are budgeted against the effective
  // deadline — the 210s hard deadline minus the 45s safety reserve
  // (raised from 30s 2026-12-11 after proof a7e8d23d turn 8 aborted at
  // 210001ms; live throughput ran >=17% below planning rates)
  // = 165s — so reserving the 384-token minimum useful completion
  // (~56s of decode) leaves ~109s of prefill -> 2990 prompt tokens.
  delete process.env.PARIS_CPU_PREFILL_TOKENS_PER_SEC;
  delete process.env.PARIS_CPU_DECODE_TOKENS_PER_SEC;
  expect(PARIS_TURN_SAFETY_RESERVE_MS).toBe(45_000);
  expect(maxPromptTokensForDeadline({})).toBe(2990);
  // The ceiling is exactly the guard's admission boundary.
  const atCeiling = [{ role: 'system', content: 'x'.repeat((2990 - 12) * 3) }];
  expect(estimatePromptTokens(atCeiling)).toBe(2990);
  expect(budgetRepairTurn({ messages: atCeiling, maxTokens: 1536 }).fits).toBe(true);
  const overCeiling = [{ role: 'system', content: 'x'.repeat((2991 - 12) * 3) }];
  expect(budgetRepairTurn({ messages: overCeiling, maxTokens: 1536 }).fits).toBe(false);
  // Recalibration moves the ceiling: measured rates are the env overrides.
  process.env.PARIS_CPU_PREFILL_TOKENS_PER_SEC = '40';
  process.env.PARIS_CPU_DECODE_TOKENS_PER_SEC = '12';
  expect(maxPromptTokensForDeadline({})).toBe(5320);
  delete process.env.PARIS_CPU_PREFILL_TOKENS_PER_SEC;
  delete process.env.PARIS_CPU_DECODE_TOKENS_PER_SEC;
  expect(() => maxPromptTokensForDeadline({ deadlineMs: 0 })).toThrow('PARIS_TURN_DEADLINE_REQUIRED');
  expect(() => maxPromptTokensForDeadline({ completionTokens: 0 })).toThrow('PARIS_TURN_COMPLETION_TOKENS_REQUIRED');
});

it('escalates the safety reserve per inference strike, capped, never below base', () => {
  // A later attempt is budgeted strictly safer than the one that
  // failed: +15s per strike from the 45s base, capped at 90s.
  expect(parisTurnReserveMs(0)).toBe(45_000);
  expect(parisTurnReserveMs(1)).toBe(60_000);
  expect(parisTurnReserveMs(2)).toBe(75_000);
  expect(parisTurnReserveMs(3)).toBe(90_000);
  expect(parisTurnReserveMs(9)).toBe(90_000);
  // Malformed strike counts fail safe to the base reserve.
  expect(parisTurnReserveMs(-1)).toBe(45_000);
  expect(parisTurnReserveMs(Number.NaN)).toBe(45_000);
  // The escalated reserve shrinks both the prompt ceiling and the
  // admitted completion allowance for the same turn.
  delete process.env.PARIS_CPU_PREFILL_TOKENS_PER_SEC;
  delete process.env.PARIS_CPU_DECODE_TOKENS_PER_SEC;
  expect(maxPromptTokensForDeadline({ reserveMs: parisTurnReserveMs(3) })).toBe(1751);
  const messages = [{ role: 'system', content: 'Rules. '.repeat(100) }];
  const base = budgetRepairTurn({ messages, maxTokens: 1536 });
  const struck = budgetRepairTurn({ messages, maxTokens: 1536, reserveMs: parisTurnReserveMs(3) });
  expect(base.fits).toBe(true);
  expect(struck.fits).toBe(true);
  expect(struck.maxCompletionTokens).toBeLessThan(base.maxCompletionTokens);
});
