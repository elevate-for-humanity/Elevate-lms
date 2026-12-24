import { spawnSync } from 'node:child_process';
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

  it('guard: the sync output is applied — committed maxDuration literals match the chain', () => {
    // Owner directive (Dec 23, 2026): a drifted route gets FIXED, not
    // failed. The fix is structural — constants consumed in code, and
    // scripts/sync-deadline-chain.mjs rewriting the platform-level
    // maxDuration literal. This test is the guard on that fix: it
    // asserts the committed values are the sync's output.
    for (const entry of AI_ROUTE_DEADLINE_CHAIN) {
      if (entry.disposition !== 'aligned') continue;
      const source = read(entry.route);
      expect(maxDurationOf(source), entry.route).toBe(entry.maxDurationSeconds);
      expect(entry.deadlineMs, entry.route).toBe(LONG_JOB_DEADLINE_MS);
      expect(entry.maxDurationSeconds, entry.route).toBe(LONG_JOB_MAX_DURATION_SECONDS);
      if (entry.route.endsWith('cron/paris-code-repair/route.ts')) {
        // The repair deadline lives in the code engineer, not the cron
        // route — and it consumes the shared constant, not a literal.
        const engineer = read('lib/devstudio/paris-code-engineer.ts');
        expect(engineer).toContain('LONG_JOB_DEADLINE_MS');
        expect(engineer).not.toContain('285_000');
      } else if (entry.route.endsWith('website-builder/ai-generate/route.ts')) {
        // The generation deadline lives in the response wrapper the
        // route delegates to — and it consumes the shared constant,
        // not a literal.
        const wrapper = read('lib/website-builder/generation-response.ts');
        expect(wrapper).toContain('LONG_JOB_DEADLINE_MS');
        expect(wrapper).not.toContain('285_000');
      } else {
        expect(
          source.includes('longJobDeadlineSignal') || source.includes('LONG_JOB_DEADLINE_MS'),
          entry.route,
        ).toBe(true);
      }
    }
    // Lib-level long-job consumers also take the chain constant; a
    // local 285_000 literal anywhere in them is silent drift.
    const council = read('lib/ai/elevate-council.ts');
    expect(council).toContain('LONG_JOB_DEADLINE_MS');
    expect(council).not.toContain('285_000');
  });

  it('guard: the deadline sync is wired and reports no drift on committed sources', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.['sync:deadline-chain']).toBe('node scripts/sync-deadline-chain.mjs');
    expect(pkg.scripts?.['check:deadline-chain']).toBe(
      'node scripts/sync-deadline-chain.mjs --check',
    );
    const result = spawnSync('node', ['scripts/sync-deadline-chain.mjs', '--check'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain('deadline chain in sync');
  });

  it('no aligned entry may sit at or below the provider clamp', () => {
    for (const entry of AI_ROUTE_DEADLINE_CHAIN) {
      if (entry.disposition !== 'aligned') continue;
      expect(entry.deadlineMs ?? 0, entry.route).toBeGreaterThan(OWNED_PROVIDER_CLAMP_MS);
      expect((entry.maxDurationSeconds ?? 0) * 1000, entry.route).toBeGreaterThan(entry.deadlineMs ?? 0);
    }
  });

  it('documents the website generator chain after its fix landed (Dec 24, 2026)', () => {
    const generator = AI_ROUTE_DEADLINE_CHAIN.find((entry) =>
      entry.route.endsWith('website-builder/ai-generate/route.ts'),
    );
    expect(generator?.disposition).toBe('aligned');
    expect(generator?.deadlineMs).toBe(LONG_JOB_DEADLINE_MS);
    expect(generator?.maxDurationSeconds).toBe(LONG_JOB_MAX_DURATION_SECONDS);
    expect(maxDurationOf(read(generator!.route))).toBe(300);
    // The oversize path the fix added: a durable job advanced through
    // the jobs route on the background path, never a bigger constant.
    const jobs = AI_ROUTE_DEADLINE_CHAIN.find((entry) =>
      entry.route.endsWith('website-builder/ai-generate/jobs/[jobId]/route.ts'),
    );
    expect(jobs?.disposition).toBe('background');
    expect(jobs?.job).toBe('generation');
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
