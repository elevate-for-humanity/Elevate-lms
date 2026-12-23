import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AI_ROUTE_DEADLINE_CHAIN,
  LONG_JOB_DEADLINE_MS,
  LONG_JOB_MAX_DURATION_SECONDS,
  OWNED_PROVIDER_CLAMP_MS,
} from '@/lib/ai/deadline-chain';

const root = process.cwd();
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

function maxDurationOf(source: string): number | null {
  const match = source.match(/export const maxDuration\s*=\s*(\d+)/);
  return match ? Number(match[1]) : null;
}

describe('AI route deadline chain', () => {
  it('keeps the canonical chain: provider clamp 270s < long-job deadline 285s < maxDuration 300s', () => {
    expect(OWNED_PROVIDER_CLAMP_MS).toBe(270_000);
    expect(LONG_JOB_DEADLINE_MS).toBe(285_000);
    expect(LONG_JOB_MAX_DURATION_SECONDS).toBe(300);
    expect(OWNED_PROVIDER_CLAMP_MS).toBeLessThan(LONG_JOB_DEADLINE_MS);
    expect(LONG_JOB_DEADLINE_MS).toBeLessThan(LONG_JOB_MAX_DURATION_SECONDS * 1000);
    // The provider clamp the manifest is sized against still exists.
    expect(read('lib/ai/providers/elevate.ts')).toContain('270_000');
  });

  it('every manifest route exists on disk', () => {
    for (const entry of AI_ROUTE_DEADLINE_CHAIN) {
      expect(existsSync(path.join(root, entry.route)), entry.route).toBe(true);
    }
  });

  it('every aligned long-job route actually carries the aligned chain in source', () => {
    for (const entry of AI_ROUTE_DEADLINE_CHAIN) {
      if (entry.disposition !== 'aligned') continue;
      const source = read(entry.route);
      expect(maxDurationOf(source), entry.route).toBe(entry.maxDurationSeconds);
      expect(entry.deadlineMs, entry.route).toBe(LONG_JOB_DEADLINE_MS);
      expect(entry.maxDurationSeconds, entry.route).toBe(LONG_JOB_MAX_DURATION_SECONDS);
      if (entry.route.endsWith('cron/paris-code-repair/route.ts')) {
        // The repair deadline lives in the code engineer, not the cron route.
        expect(read('lib/devstudio/paris-code-engineer.ts')).toContain('285_000');
      } else {
        expect(
          source.includes('longJobDeadlineSignal') || source.includes('LONG_JOB_DEADLINE_MS'),
          entry.route,
        ).toBe(true);
      }
    }
  });

  it('no aligned entry may sit at or below the provider clamp', () => {
    for (const entry of AI_ROUTE_DEADLINE_CHAIN) {
      if (entry.disposition !== 'aligned') continue;
      expect(entry.deadlineMs ?? 0, entry.route).toBeGreaterThan(OWNED_PROVIDER_CLAMP_MS);
      expect((entry.maxDurationSeconds ?? 0) * 1000, entry.route).toBeGreaterThan(entry.deadlineMs ?? 0);
    }
  });

  it('documents the website generator chain as landing with its own fix branch', () => {
    const generator = AI_ROUTE_DEADLINE_CHAIN.find((entry) =>
      entry.route.endsWith('website-builder/ai-generate/route.ts'),
    );
    expect(generator?.disposition).toBe('lands-with-generator-fix');
    expect(generator?.deadlineMs).toBe(LONG_JOB_DEADLINE_MS);
    expect(generator?.maxDurationSeconds).toBe(LONG_JOB_MAX_DURATION_SECONDS);
    expect(maxDurationOf(read(generator!.route))).toBe(300);
  });

  it('names the background paths instead of stretching their request windows', () => {
    const background = AI_ROUTE_DEADLINE_CHAIN.filter((entry) => entry.disposition === 'background');
    expect(background.map((entry) => entry.route)).toEqual(
      expect.arrayContaining([
        'apps/admin/app/api/admin/dev-studio/engineering/route.ts',
        'apps/admin/app/api/admin/dev-studio/own-engine/route.ts',
      ]),
    );
  });
});
