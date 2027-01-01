import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Tick timeout repair (Dec 27, 2026): the monitor workflow allows a tick
// 120s end to end (PARIS_TICK_TIMEOUT_SECONDS), but the tick route drove
// up to three active in-process repairs sequentially at a fresh 120s
// budget each, after the claim pass and phase job. Every tick with an
// active repair overran the caller's window; the caller timed out and
// reported the monitor as failed while the service was still mid-drive,
// and abandoned drives left runs unsettled. The drives now share one
// deadline inside the caller's window, and a repair whose slice does
// not fit is deferred by name to resume from its durable checkpoint on
// the next tick.
const route = readFileSync(new URL('../../apps/admin/app/api/cron/paris-code-repair/route.ts', import.meta.url), 'utf8');
const tickBlock = route.slice(route.indexOf("if(body.phase==='tick')"), route.indexOf("if(body.phase==='work')"));

test('tick drives share one deadline inside the caller window', () => {
  assert.match(tickBlock, /const DRIVE_DEADLINE_MS=100000;/);
  assert.match(tickBlock, /budgetMs:remainingMs/);
  assert.doesNotMatch(tickBlock, /budgetMs:120000/);
  // The deadline is measured from the start of the tick, so the claim
  // pass and phase job consume the same window as the drives.
  assert.match(tickBlock, /const tickStartedAt=Date\.now\(\);/);
  assert.match(tickBlock, /DRIVE_DEADLINE_MS-\(Date\.now\(\)-tickStartedAt\)/);
});

test('a repair whose slice does not fit is deferred by name, not dropped', () => {
  assert.match(tickBlock, /if\(remainingMs<MIN_DRIVE_SLICE_MS\)\{deferred\.push/);
  assert.match(tickBlock, /deferred/);
  // Deferred repairs stay visible in the tick response.
  assert.match(tickBlock, /inProcess=deferred\.length\?/);
});
