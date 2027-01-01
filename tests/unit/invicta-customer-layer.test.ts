import { describe, expect, it } from 'vitest';

import {
  decideInvictaPermission,
  resolveInvictaPermissionMode,
  validateInvictaPermissionsPatch,
} from '@/lib/invicta/permissions';
import {
  formatInvictaMemoryContext,
  validateInvictaMemoryInput,
  type InvictaMemory,
} from '@/lib/invicta/memory';
import { openVaultEnvelope, sealVaultEnvelope } from '@/lib/invicta/vault';
import { advanceScheduleTime, composeInvictaDigest } from '@/lib/invicta/schedules';
import { MEDIA_DAILY_INCLUDED, mediaImageCharge, validateInvictaImagePrompt } from '@/lib/invicta/media';
import { INVICTA_CREDIT_COSTS } from '@/lib/invicta/credit-policy';

describe('invicta per-action permissions', () => {
  it('defaults preserve the pre-permissions behavior', () => {
    expect(resolveInvictaPermissionMode({}, 'jobs.studio')).toBe('allow');
    expect(resolveInvictaPermissionMode({}, 'jobs.browser')).toBe('allow');
    expect(resolveInvictaPermissionMode({}, 'schedules.fire')).toBe('allow');
    expect(resolveInvictaPermissionMode({}, 'memory.use')).toBe('allow');
    // The vault starts at Ask: a job never touches it unconfirmed.
    expect(resolveInvictaPermissionMode({}, 'vault.use')).toBe('ask');
  });

  it('a stored mode wins; an unreadable stored mode falls back to the default', () => {
    expect(resolveInvictaPermissionMode({ 'jobs.studio': 'deny' }, 'jobs.studio')).toBe('deny');
    expect(
      resolveInvictaPermissionMode({ 'jobs.studio': 'sometimes' as never }, 'jobs.studio'),
    ).toBe('allow');
  });

  it('decides the full matrix', () => {
    expect(decideInvictaPermission('allow')).toEqual({
      allowed: true,
      mode: 'allow',
      confirmationRequired: false,
    });
    expect(decideInvictaPermission('deny', { interactive: true, confirmed: true }).allowed).toBe(false);
    // Ask in a non-interactive context (a schedule firing) refuses,
    // and does not pretend a confirmation could be gathered.
    expect(decideInvictaPermission('ask', { interactive: false })).toEqual({
      allowed: false,
      mode: 'ask',
      confirmationRequired: false,
    });
    // Ask interactively without confirmation: refused, confirmation required.
    expect(decideInvictaPermission('ask', { interactive: true })).toEqual({
      allowed: false,
      mode: 'ask',
      confirmationRequired: true,
    });
    // Ask interactively with the customer's confirmation: proceeds.
    expect(decideInvictaPermission('ask', { interactive: true, confirmed: true }).allowed).toBe(true);
  });

  it('validates patches strictly', () => {
    expect(validateInvictaPermissionsPatch({ 'jobs.studio': 'ask' })).toEqual([
      { actionKey: 'jobs.studio', mode: 'ask' },
    ]);
    expect(() => validateInvictaPermissionsPatch({ 'jobs.teleport': 'allow' })).toThrow();
    expect(() => validateInvictaPermissionsPatch({ 'jobs.studio': 'sometimes' })).toThrow();
    expect(() => validateInvictaPermissionsPatch({})).toThrow();
  });
});

describe('invicta customer memory', () => {
  it('validates and trims taught memories', () => {
    expect(
      validateInvictaMemoryInput({ kind: 'preference', title: '  Tone  ', body: '  Short answers. ' }),
    ).toEqual({ kind: 'preference', title: 'Tone', body: 'Short answers.', pinned: false });
    expect(() => validateInvictaMemoryInput({ kind: 'secret', title: 'x', body: 'y' })).toThrow();
    expect(() => validateInvictaMemoryInput({ kind: 'fact', title: '', body: 'y' })).toThrow();
  });

  it('formats the standing-context block, capped and customer-framed', () => {
    const memory: InvictaMemory = {
      id: 'm1',
      kind: 'project',
      title: 'Bakery site',
      body: 'Burgundy palette,\nno stock photos.',
      pinned: true,
      source: 'customer',
      created_at: '2026-12-27T00:00:00Z',
      updated_at: '2026-12-27T00:00:00Z',
    };
    const block = formatInvictaMemoryContext([memory]);
    expect(block).toContain('they taught you this themselves');
    expect(block).toContain('- [project] Bakery site: Burgundy palette, no stock photos.');
    expect(formatInvictaMemoryContext([])).toBeNull();
  });
});

describe('invicta customer vault envelopes', () => {
  const key = Buffer.alloc(32, 7);
  const payload = { username: 'owner@example.com', secret: 'correct horse', note: 'primary' };

  it('round-trips for the owning customer and item', () => {
    const sealed = sealVaultEnvelope(key, 'user-a', 'item-1', payload);
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(openVaultEnvelope(key, 'user-a', 'item-1', sealed)).toEqual(payload);
  });

  it('refuses every other customer, item, and key — the AAD binds all three', () => {
    const sealed = sealVaultEnvelope(key, 'user-a', 'item-1', payload);
    expect(() => openVaultEnvelope(key, 'user-b', 'item-1', sealed)).toThrow();
    expect(() => openVaultEnvelope(key, 'user-a', 'item-2', sealed)).toThrow();
    expect(() => openVaultEnvelope(Buffer.alloc(32, 9), 'user-a', 'item-1', sealed)).toThrow();
    expect(() => openVaultEnvelope(key, 'user-a', 'item-1', 'v2.x.y.z')).toThrow();
  });
});

describe('invicta schedules', () => {
  const now = new Date('2026-12-27T12:00:00Z');

  it('advances by whole cadence steps, strictly past now — one firing, never a burst', () => {
    // Three days stale on a daily cadence lands tomorrow, not three firings today.
    expect(advanceScheduleTime('2026-12-24T09:00:00Z', 'daily', now)).toBe('2026-12-28T09:00:00.000Z');
    expect(advanceScheduleTime('2026-12-13T09:00:00Z', 'weekly', now)).toBe('2027-01-03T09:00:00.000Z');
    // A future time is left alone.
    expect(advanceScheduleTime('2026-12-28T09:00:00Z', 'daily', now)).toBe('2026-12-28T09:00:00.000Z');
  });

  it('composes a digest from the customer\u2019s own records only', () => {
    const digest = composeInvictaDigest({
      cadence: 'daily',
      feed: [
        { id: '1', kind: 'job_started', title: 'A', detail: null, at: '', runId: null },
        { id: '2', kind: 'job_completed', title: 'A', detail: null, at: '', runId: null },
      ],
      goals: [
        {
          id: 'g1',
          user_id: 'user-a',
          title: 'Launch the bakery site',
          detail: null,
          target_date: null,
          status: 'active',
          space_id: null,
          created_at: '',
          updated_at: '',
          progress: { total: 2, completed: 1 },
        },
      ],
      ideas: [
        {
          key: 'idea-1',
          title: 'Try again',
          body: 'A job needs attention.',
          action: { type: 'link', href: '/apps/invicta/studio', label: 'Open Studio' },
        },
      ],
    });
    expect(digest.title).toBe('Your daily Invicta digest');
    expect(digest.body).toContain('1 job started, 1 completed');
    expect(digest.body).toContain('Goal \u201cLaunch the bakery site\u201d: 1 of 2 attached jobs completed.');
  });
});

describe('invicta media', () => {
  it('validates image prompts', () => {
    expect(validateInvictaImagePrompt({ prompt: '  a golden phoenix  ' })).toBe('a golden phoenix');
    expect(() => validateInvictaImagePrompt({ prompt: 'no' })).toThrow();
    expect(() => validateInvictaImagePrompt({})).toThrow();
  });

  it('meters images past the daily included allowance (owner ruling, Dec 27 2026)', () => {
    // The owner's number: 20 included a day.
    expect(MEDIA_DAILY_INCLUDED).toBe(20);
    // Creations 1..20 are included — the 20th image (count 19 before it) is still free.
    expect(mediaImageCharge(0)).toEqual({ included: true, credits: 0 });
    expect(mediaImageCharge(MEDIA_DAILY_INCLUDED - 1)).toEqual({ included: true, credits: 0 });
    // Creation 21 (count 20 before it) and beyond are charged at the policy rate.
    expect(mediaImageCharge(MEDIA_DAILY_INCLUDED)).toEqual({
      included: false,
      credits: INVICTA_CREDIT_COSTS.media_image,
    });
    expect(mediaImageCharge(MEDIA_DAILY_INCLUDED + 5)).toEqual({
      included: false,
      credits: INVICTA_CREDIT_COSTS.media_image,
    });
    // The rate is a real, positive, whole-credit price from the policy table.
    expect(Number.isInteger(INVICTA_CREDIT_COSTS.media_image)).toBe(true);
    expect(INVICTA_CREDIT_COSTS.media_image).toBeGreaterThan(0);
  });
});
