import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  elevateCompletionBudget,
  elevateDispatchBudget,
  elevateTimeFitCompletionTokens,
} from '@/lib/ai/providers/elevate';

describe('Elevate provider completion budget (context-capacity probe)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('clamps an 8000-token request below the default model context limit', () => {
    const budget = elevateCompletionBudget({
      messages: [{ role: 'user', content: 'Create a final assessment.' }],
      maxTokens: 8000,
    });

    expect(budget).toBeLessThan(8000);
    expect(budget).toBeLessThan(8192);
  });

  it('accounts for larger prompts and a configured context window', () => {
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '4096');
    const budget = elevateCompletionBudget({
      messages: [{ role: 'user', content: 'x'.repeat(3000) }],
      maxTokens: 8000,
    });

    expect(budget).toBe(2572);
  });

  it('rejects prompts that leave no safe completion capacity', () => {
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '2048');

    expect(() => elevateCompletionBudget({
      messages: [{ role: 'user', content: 'x'.repeat(4500) }],
      maxTokens: 8000,
    })).toThrow('prompt is too large');
  });

  it('leaves below-generation-class requests on the context budget, however large the prompt', () => {
    // Dev Studio chat shape: a ~4,040-token system prompt asking for a
    // 2,048-token allowance. The probe is a capacity contract — callers
    // size their own requests from it — so it stays context-only.
    const budget = elevateCompletionBudget({
      messages: [{ role: 'system', content: 'x'.repeat(12084) }],
      maxTokens: 2048,
    });

    expect(budget).toBe(2048);
  });
});

describe('Elevate dispatch budget (owned-CPU time fit)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('clamps a generation-class CPU request to the time fit instead of the context fit', () => {
    // 1,012 estimated prompt tokens prefill in ~36.7s at the calibrated
    // rate, leaving 873 completion tokens inside the 210s window after
    // the 45s reserve — below the 2,572 the context alone would allow.
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '4096');
    const budget = elevateDispatchBudget({
      messages: [{ role: 'user', content: 'x'.repeat(3000) }],
      maxTokens: 8000,
    });

    expect(budget).toBe(873);
  });

  it('keeps the context budget for generation-class requests on the GPU tier', () => {
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '4096');
    vi.stubEnv('ELEVATE_LLM_GPU_CONTEXT_TOKENS', '4096');
    vi.stubEnv('PARIS_GPU_ENABLED', 'true');
    vi.stubEnv('PARIS_INFERENCE_TIER', 'gpu');
    const budget = elevateDispatchBudget({
      messages: [{ role: 'user', content: 'x'.repeat(3000) }],
      maxTokens: 8000,
    });

    expect(budget).toBe(2572);
  });

  it('does not time-fit below-generation-class dispatches', () => {
    const budget = elevateDispatchBudget({
      messages: [{ role: 'system', content: 'x'.repeat(12084) }],
      maxTokens: 2048,
    });

    expect(budget).toBe(2048);
  });

  it('refuses a generation-class CPU turn whose prompt alone eats the window, before any slot is burned', () => {
    // The website-generator shape: ~5,212 estimated prompt tokens prefill
    // in ~189s at the calibrated rate, so no useful completion fits the
    // 210s window. Production died at ~232s on exactly this shape; the
    // dispatch budget must now fail in ~0ms with the named error.
    expect(() => elevateDispatchBudget({
      messages: [{ role: 'user', content: 'x'.repeat(15600) }],
      maxTokens: 10000,
    })).toThrow('ELEVATE_TURN_EXCEEDS_TIME_BUDGET');
  });

  it('sizes the time fit from the calibrated rates and the request window', () => {
    expect(elevateTimeFitCompletionTokens({ promptTokens: 1012, timeoutMs: 210_000 })).toBe(873);
    expect(elevateTimeFitCompletionTokens({ promptTokens: 5212, timeoutMs: 210_000 })).toBe(0);
    // Even at the 270s provider clamp the brief-shaped prompt leaves only
    // 243 completion tokens — below the minimum useful allowance.
    expect(elevateTimeFitCompletionTokens({ promptTokens: 5212, timeoutMs: 270_000 })).toBe(243);
  });
});
