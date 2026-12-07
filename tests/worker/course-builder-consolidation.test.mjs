/**
 * Item 6 — Course Builder consolidation tests.
 * Run: node --test tests/worker/course-builder-consolidation.test.mjs
 *
 * Covers: entry-point inventory (every former entry point resolves to the
 * canonical path or carries a recorded disposition), worker claim/process
 * against a fixture queue (including the Nov 6 ownerPaused freeze and its
 * unfreeze normalization), the stranded-job classifier, and idempotency.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  CANONICAL_BUILDER, BUILDER_ENTRY_POINTS, API_FAMILIES,
  LEGACY_QUEUE_TABLES, LEGACY_WRITERS,
} from '../../lib/course-builder/canonical-registry.mjs';
import {
  normalizeBuildProfile, claimBlockReason, claimNextJob,
  submitCourseBuild, classifyStrandedJob, classifyStrandedJobs,
  buildDispositionSql,
} from '../../lib/course-builder/canonical-service.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

/* ---------------- inventory ---------------- */

test('inventory: exactly the 11 audited entry points, one canonical', () => {
  assert.equal(BUILDER_ENTRY_POINTS.length, 11);
  const canonical = BUILDER_ENTRY_POINTS.filter((e) => e.disposition === 'canonical');
  assert.deepEqual(canonical.map((e) => e.path), ['/studio/courses']);
  for (const e of BUILDER_ENTRY_POINTS) {
    assert.ok(e.disposition && e.reason, `${e.id} needs disposition + recorded reason`);
    if (e.disposition === 'redirect') assert.ok(e.target?.startsWith('/studio'), `${e.id} must redirect into Studio`);
  }
});

test('inventory: every API family resolves to canonical or carries a recorded disposition', () => {
  assert.ok(API_FAMILIES.length >= 8);
  for (const f of API_FAMILIES) {
    assert.ok(f.disposition && f.reason, `${f.id} needs disposition + recorded reason`);
    if (f.disposition === 'retired' || f.disposition === 'canonical-adapter') {
      assert.equal(f.target, CANONICAL_BUILDER.api, `${f.id} must point at the canonical API`);
    }
  }
  assert.deepEqual([...CANONICAL_BUILDER.queueTables], ['ultimate_course_builds', 'ultimate_build_jobs']);
});

test('inventory: redirect stubs on disk point at the canonical builder', () => {
  const cb = read('apps/admin/app/course-builder/page.tsx');
  assert.match(cb, /redirect\('\/studio\/courses'\)/);
  const cs = read('apps/admin/app/course-studio/page.tsx');
  assert.match(cs, /redirect\('\/studio\/courses'\)/);
});

test('inventory: retired API routes return 410 with the canonical path', () => {
  for (const p of [
    'apps/admin/app/api/admin/generate-course/route.ts',
    'apps/admin/app/api/admin/programs/[programId]/auto-generate-course/route.ts',
  ]) {
    const src = read(p);
    assert.match(src, /RETIRED_COURSE_BUILDER_ENTRY_POINT/, p);
    assert.match(src, /status: 410/, p);
    assert.match(src, /\/api\/admin\/ultimate-course-builder/, p);
  }
  const lms = read('apps/lms/app/api/ai/generate-course/route.ts');
  assert.match(lms, /RETIRED_COURSE_BUILDER_ENTRY_POINT/);
  assert.match(lms, /mode === 'course'/);
});

test('inventory: legacy queue writers are retired and legacy tables get no new writers', () => {
  for (const w of LEGACY_WRITERS) {
    const src = read(w.file);
    assert.match(src, /LEGACY_COURSE_GENERATION_QUEUE_RETIRED/, `${w.fn} must be retired`);
    assert.ok(LEGACY_QUEUE_TABLES.includes(w.table));
  }
  // The canonical service itself must never touch a legacy table.
  const svc = read('lib/course-builder/canonical-service.mjs');
  for (const t of LEGACY_QUEUE_TABLES) assert.ok(!svc.includes(`'${t}'`), `service must not reference ${t}`);
});

test('unfreeze migration: backfills explicit ownerPaused, adds the guard trigger, touches no claim function', () => {
  const sql = read('supabase/migrations/20261207120000_course_builder_claim_unfreeze.sql');
  assert.match(sql, /profile \|\| '\{"ownerPaused":false\}'::jsonb/);
  assert.match(sql, /ensure_ultimate_build_owner_paused_explicit/);
  assert.match(sql, /BEFORE INSERT OR UPDATE OF profile ON public\.ultimate_course_builds/);
  assert.ok(!/CREATE OR REPLACE FUNCTION public\.claim_/.test(sql), 'must not rewrite the claim function');
  assert.ok(!/ownerPaused":true/.test(sql), 'must never unpause an explicitly paused build');
});

/* ---------------- fixture queue: claim / process ---------------- */

const NOW = Date.parse('2026-12-07T12:00:00Z');
function fixtureQueue() {
  return {
    buildsById: {
      b1: { id: 'b1', course_id: 'c1', status: 'running', profile: { ownerPaused: false } },
      legacy: { id: 'legacy', course_id: 'c1', status: 'running', profile: {} }, // no ownerPaused key
      paused: { id: 'paused', course_id: 'c1', status: 'running', profile: { ownerPaused: true } },
    },
    coursesById: { c1: { id: 'c1', status: 'draft' } },
    jobs: [
      { id: 'j-paused', build_id: 'paused', job_type: 'course_build', status: 'queued', priority: 1, attempts: 0, max_attempts: 3, available_at: '2026-11-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z', payload: {} },
      { id: 'j-legacy', build_id: 'legacy', job_type: 'course_build', status: 'queued', priority: 1, attempts: 0, max_attempts: 3, available_at: '2026-11-02T00:00:00Z', created_at: '2026-11-02T00:00:00Z', payload: {} },
      { id: 'j-main', build_id: 'b1', job_type: 'course_build', status: 'queued', priority: 5, attempts: 0, max_attempts: 3, available_at: '2026-11-03T00:00:00Z', created_at: '2026-11-03T00:00:00Z', payload: {} },
      { id: 'j-media', build_id: 'b1', job_type: 'lesson_autopilot:x:media', status: 'queued', priority: 1, attempts: 0, max_attempts: 3, available_at: '2026-11-03T00:00:00Z', created_at: '2026-11-03T00:00:00Z', payload: { autopilot: { role: 'media', poolId: 'p1', competencyId: 'x' } } },
    ],
  };
}

test('worker claim: the Nov 6 freeze — a build with no ownerPaused key is NOT claimable', () => {
  const q = fixtureQueue();
  const legacy = q.jobs.find((j) => j.id === 'j-legacy');
  assert.equal(claimBlockReason(legacy, q.buildsById.legacy, q.coursesById.c1, { now: NOW }), 'OWNER_PAUSED_NOT_EXPLICIT');
  const paused = q.jobs.find((j) => j.id === 'j-paused');
  assert.equal(claimBlockReason(paused, q.buildsById.paused, q.coursesById.c1, { now: NOW }), 'OWNER_PAUSED');
});

test('worker claim: after normalization the legacy job is claimable; the paused build stays paused', () => {
  const q = fixtureQueue();
  q.buildsById.legacy.profile = normalizeBuildProfile(q.buildsById.legacy.profile);
  assert.equal(q.buildsById.legacy.profile.ownerPaused, false);
  assert.equal(normalizeBuildProfile({ ownerPaused: true }).ownerPaused, true);
  // Coordinator claim skips autopilot jobs and takes the highest-priority claimable job.
  const claimed = claimNextJob(q, { workerId: 'worker-1', now: NOW });
  assert.equal(claimed.id, 'j-legacy');
  assert.equal(claimed.status, 'running');
  assert.equal(claimed.lease_owner, 'worker-1');
  assert.equal(claimed.attempts, 1);
  // Role claim takes the media job only for the media role.
  const media = claimNextJob(q, { workerId: 'worker-2', role: 'media', now: NOW });
  assert.equal(media.id, 'j-media');
  assert.equal(claimNextJob(q, { workerId: 'worker-3', role: 'quality', now: NOW }), null);
  // Paused build's job is never claimed.
  assert.equal(q.jobs.find((j) => j.id === 'j-paused').status, 'queued');
});

test('worker process: a claimed job completes through the fixture lifecycle and frees the next claim', () => {
  const q = fixtureQueue();
  q.buildsById.legacy.profile = normalizeBuildProfile(q.buildsById.legacy.profile);
  const job = claimNextJob(q, { workerId: 'w', now: NOW });
  job.status = 'completed'; job.lease_owner = null; job.lease_expires_at = null; // worker completion write
  const next = claimNextJob(q, { workerId: 'w', now: NOW });
  assert.equal(next.id, 'j-main');
});

test('worker claim: expired lease is swept back to queued, exhausted lease to failed', () => {
  const q = fixtureQueue();
  const j = q.jobs.find((x) => x.id === 'j-main');
  Object.assign(j, { status: 'running', lease_owner: 'dead', lease_expires_at: '2026-12-07T11:00:00Z', attempts: 1 });
  claimNextJob(q, { workerId: 'w2', now: NOW });
  assert.equal(j.status, 'running'); // re-claimed by w2 after sweep
  assert.equal(j.lease_owner, 'w2');
  const k = q.jobs.find((x) => x.id === 'j-legacy');
  q.buildsById.legacy.profile = normalizeBuildProfile(q.buildsById.legacy.profile);
  Object.assign(k, { status: 'running', lease_owner: 'dead', lease_expires_at: '2026-12-07T11:00:00Z', attempts: 3, max_attempts: 3 });
  claimNextJob(q, { workerId: 'w3', now: NOW });
  assert.equal(k.status, 'failed');
});

/* ---------------- stranded-job classifier ---------------- */

function strandedCtx() {
  return {
    buildsById: {
      ok: { id: 'ok', course_id: 'c1', status: 'running', profile: { ownerPaused: false } },
      legacy: { id: 'legacy', course_id: 'c1', status: 'running', profile: {} },
      paused: { id: 'paused', course_id: 'c1', status: 'running', profile: { ownerPaused: true } },
      pub: { id: 'pub', course_id: 'c1', status: 'published', profile: { ownerPaused: false } },
      arch: { id: 'arch', course_id: 'c2', status: 'running', profile: { ownerPaused: false } },
    },
    coursesById: { c1: { id: 'c1', status: 'draft' }, c2: { id: 'c2', status: 'archived' } },
    repairReceiptIds: new Set(['receipt-live']),
  };
}
const q = (over) => ({ id: 'x', build_id: 'ok', status: 'queued', attempts: 0, max_attempts: 3, available_at: '2026-11-01T00:00:00Z', payload: {}, ...over });

test('classifier: resume vs write-off dispositions with reasons', () => {
  const ctx = strandedCtx();
  assert.deepEqual(classifyStrandedJob(q({}), ctx), { jobId: 'x', buildId: 'ok', disposition: 'resume', reason: 'CLAIMABLE_AFTER_WORKER_RESTART' });
  assert.equal(classifyStrandedJob(q({ build_id: 'gone' }), ctx).reason, 'BUILD_MISSING');
  assert.equal(classifyStrandedJob(q({ build_id: 'arch' }), ctx).reason, 'COURSE_ARCHIVED');
  assert.equal(classifyStrandedJob(q({ build_id: 'pub' }), ctx).reason, 'BUILD_ALREADY_PUBLISHED');
  assert.equal(classifyStrandedJob(q({ attempts: 3, max_attempts: 3 }), ctx).reason, 'RETRY_BUDGET_EXHAUSTED');
  assert.equal(classifyStrandedJob(q({ build_id: 'paused' }), ctx).reason, 'OWNER_PAUSED_AWAITS_EXPLICIT_RESUME');
  assert.equal(classifyStrandedJob(q({ build_id: 'legacy' }), ctx).reason, 'LEGACY_PROFILE_NORMALIZED_BY_UNFREEZE_MIGRATION');
  assert.equal(classifyStrandedJob(q({ available_at: null }), ctx).reason, 'AVAILABILITY_NORMALIZED_BY_UNFREEZE_MIGRATION');
  assert.equal(classifyStrandedJob(q({ status: 'failed' }), ctx).disposition, 'not_stranded');
});

test('classifier: autopilot prerequisite chain — pending resumes, terminal writes off, dead receipt named', () => {
  const ctx = strandedCtx();
  const pre = (over) => ({ id: 'pre', build_id: 'ok', status: 'completed', attempts: 1, max_attempts: 3, payload: {}, monitor: {}, ...over });
  const child = (preJob) => q({ payload: { autopilot: { role: 'media', prerequisiteJobId: 'pre' } } });
  let c = classifyStrandedJobs([child(), pre({ status: 'queued' })], ctx);
  assert.equal(c[0].reason, 'PREREQUISITE_PENDING');
  c = classifyStrandedJobs([child(), pre({ status: 'failed', monitor: { repairId: 'receipt-live' } })], ctx);
  assert.deepEqual([c[0].disposition, c[0].reason], ['write_off', 'PREREQUISITE_TERMINAL']);
  c = classifyStrandedJobs([child(), pre({ status: 'failed', monitor: { repairId: null } })], ctx);
  assert.deepEqual([c[0].disposition, c[0].reason], ['write_off', 'PREREQUISITE_FAILED_REPAIR_RECEIPT_MISSING']);
  c = classifyStrandedJobs([child(), pre({ status: 'failed', monitor: { repairId: 'receipt-deleted' } })], ctx);
  assert.equal(c[0].reason, 'PREREQUISITE_FAILED_REPAIR_RECEIPT_MISSING');
  assert.equal(classifyStrandedJob(child(), ctx).reason, 'PREREQUISITE_MISSING');
});

test('classifier + SQL: idempotent — reclassification is stable and write-off SQL is queue-guarded', () => {
  const ctx = strandedCtx();
  const jobs = [q({ id: 'a' }), q({ id: 'b', attempts: 3, max_attempts: 3 }), q({ id: 'c', build_id: 'pub' })];
  const first = classifyStrandedJobs(jobs, ctx);
  assert.deepEqual(classifyStrandedJobs(jobs, ctx), first);
  const sql = buildDispositionSql(first);
  assert.equal((sql.match(/update public\.ultimate_build_jobs/g) ?? []).length, 2); // only write-offs
  assert.match(sql, /where id='b' and status='queued'/);
  assert.match(sql, /STRANDED_WRITE_OFF:RETRY_BUDGET_EXHAUSTED/);
  assert.ok(!sql.includes("id='a'"), 'resume rows need no write');
});

/* ---------------- service submission idempotency ---------------- */

test('service: submitCourseBuild stamps the canonical marker and dedupes per build', async () => {
  const active = new Map();
  const fakeQueue = {
    async enqueue(buildId, payload) {
      if (active.has(buildId)) return active.get(buildId); // UltimateJobQueue active-job dedupe
      const job = { id: 'job-1', build_id: buildId, status: 'queued', payload };
      active.set(buildId, job);
      return job;
    },
  };
  const first = await submitCourseBuild({ queue: fakeQueue, buildId: 'b1', idempotencyKey: 'k-1', requestedBy: 'LIZZY' });
  assert.equal(first.job.id, 'job-1');
  assert.equal(first.job.payload.__canonical.service, 'canonical-course-builder-service');
  assert.equal(first.job.payload.__canonical.requestedBy, 'LIZZY');
  const again = await submitCourseBuild({ queue: fakeQueue, buildId: 'b1', idempotencyKey: 'k-1', requestedBy: 'LIZZY' });
  assert.equal(again.job.id, 'job-1');
  assert.equal(active.size, 1);
  await assert.rejects(() => submitCourseBuild({ queue: fakeQueue, buildId: 'b1' }), /IDEMPOTENCY_KEY_REQUIRED/);
  assert.ok(existsSync(path.join(ROOT, 'lib/ultimate-course-builder/worker/job-queue.ts')), 'canonical worker exists');
});
