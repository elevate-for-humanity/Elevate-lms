import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressedGoalPartsAfterWrite,
  extractGoalParts,
  goalPartAddressedByWrite,
  goalPartsDirective,
  missingGoalParts,
} from '../../lib/devstudio/paris-goal-parts.mjs';
import {missingRepairDeliverables} from '../../lib/devstudio/paris-repair-deliverables.mjs';

// The fresh proof's goal, verbatim from ledger row a7e8d23d
// (goal md5 d83a00f055aa3df6700f20666b90707b).
const PROOF_GOAL = "Fix the Business Admin video process-queue claim defect in elevate-for-humanity/Elevate-lms so that already-rendered video jobs can acquire real quality evidence and complete.\n\nDEFECT (proven in production, 2026-11-27): 35 video_jobs for course e9a2547c-ae03-418e-97fc-51377d438f8c are status='queued', review_status='not_ready', video_url PRESENT, quality_evidence EMPTY, retry_count=0 (dating from 2026-08-23). They fall into a crack in the claim_video_jobs RPC: (1) render candidates require nullif(btrim(video_url),'') IS NULL, so a queued job that already has a URL is never claimable for rendering; (2) the promotion block (queued -> complete) requires review_status='approved' AND quality_evidence->>'gateVersion' = 'media-quality-v7' AND evidence keys mediaSha256/captionUrl/transcriptUrl \u2014 the 35 have not_ready + no evidence, so they are never promoted. The route POST /api/internal/videos/process-queue counts them as pending (status queued) so pendingCourseIds is non-empty, but the RPC returns 0 rows and the route answers {started:0, reason:'queue-empty'} (route.ts line 333). It is NOT RLS and NOT the Admin DB client. Quality evidence is produced ONLY inside processClaimedVideoJob after a FRESH render (enforceMediaQuality on the new result.videoUrl, lib/video/process-video-job.ts ~line 772); no inspection-only path exists for an existing file, so these files can never acquire evidence as the pipeline stands. VERSION SKEW: the RPC promotion predicate pins gate 'media-quality-v7' while the live gate stamps 'media-quality-v9' (lib/video/media-quality-gate.ts) \u2014 even v9 evidence would not satisfy the RPC promotion block.\n\nFIX (bounded):\n1. New migration revising claim_video_jobs: add an INSPECTION candidate class \u2014 status='queued' AND video_url present AND (quality_evidence empty OR its gateVersion <> the current live gate version) AND retry_count < 3 AND dead_lettered_at IS NULL \u2014 claimed in a way the worker can observe (the worker can branch on video_url presence). Align the promotion block's gateVersion with the live gate ('media-quality-v9') so inspected+approved rows can promote.\n2. lib/video/process-video-job.ts: at the top of runClaimedVideoJob (after heartbeat setup), when a claimed job already carries a video_url and its evidence is missing/stale, run enforceMediaQuality against the EXISTING url (with the caption/transcript inputs already on the job) instead of re-rendering; on pass persist quality_evidence and the review outcome exactly as the post-render path does (~lines 772-826); on failure record the honest failure class/evidence. Claimed jobs WITHOUT a url keep the existing render flow unchanged.\n3. Tests: unit coverage for the inspection branch (an existing-url job inspects and does not re-render) plus migration predicate coverage mirroring the existing media-authority test style.\n\nHARD CONSTRAINTS: quality_evidence must be produced only by actually running enforceMediaQuality \u2014 never hand-written, fabricated, or backfilled; do not weaken the quality gate or the promotion requirements beyond aligning the gateVersion with the live gate; no production data edits; billing is QuickBooks + PayPal only, never Stripe.\n\nACCEPTANCE: after the fix is deployed, POST /api/internal/videos/process-queue for course e9a2547c no longer returns queue-empty while those jobs are pending, and the 35 stuck jobs begin moving through inspection with real gate-produced evidence.";

test('the proof goal declares exactly its three bounded parts', () => {
  const parts = extractGoalParts(PROOF_GOAL);
  assert.equal(parts.length, 3);
  assert.equal(parts[0].kind, 'migration');
  assert.ok(parts[0].symbols.includes('claim_video_jobs'));
  assert.equal(parts[1].kind, 'source');
  assert.deepEqual(parts[1].paths, ['lib/video/process-video-job.ts']);
  assert.ok(parts[1].symbols.includes('runClaimedVideoJob'));
  assert.ok(parts[1].symbols.includes('enforceMediaQuality'));
  assert.equal(parts[2].kind, 'test');
});

test('goals without a bounded artifact list declare no parts', () => {
  assert.deepEqual(extractGoalParts('Fix the login redirect on the dashboard.'), []);
  assert.deepEqual(extractGoalParts('Steps:\n1. Investigate the failure\n2. Fix what you find\n3. Ship it'), []);
  assert.deepEqual(extractGoalParts(''), []);
  assert.deepEqual(extractGoalParts(undefined), []);
});

test('a part is addressed only by the artifact it names', () => {
  const [migration, source, tests] = extractGoalParts(PROOF_GOAL);
  // Migration part: a create under supabase/migrations/ only.
  assert.equal(goalPartAddressedByWrite(migration,
    {type: 'create', path: 'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql', text: 'select 1'}), false);
  assert.equal(goalPartAddressedByWrite(migration,
    {type: 'create', path: 'lib/video/claim.ts', text: 'claim_video_jobs'}), false);
  assert.equal(goalPartAddressedByWrite(migration,
    {type: 'replace', path: 'supabase/migrations/20261206090000_x.sql', text: 'select 1'}), false);
  // Source part: the named file AND a named symbol in the written text.
  assert.equal(goalPartAddressedByWrite(source,
    {type: 'replace', path: 'lib/video/process-video-job.ts',
     text: 'if (job.video_url) { await enforceMediaQuality(job); } // branch inside runClaimedVideoJob'}), true);
  assert.equal(goalPartAddressedByWrite(source,
    {type: 'replace', path: 'lib/video/process-video-job.ts', text: 'const x = 1;'}), false);
  assert.equal(goalPartAddressedByWrite(source,
    {type: 'replace', path: 'lib/video/media-quality-gate.ts', text: 'runClaimedVideoJob'}), false);
  // Test part: a new regression test only.
  assert.equal(goalPartAddressedByWrite(tests,
    {type: 'create', path: 'tests/worker/paris-video-inspection.test.mjs', text: 'tests the inspection branch in process-video-job'}), true);
  assert.equal(goalPartAddressedByWrite(tests,
    {type: 'create', path: 'lib/video/inspection.ts', text: 'test'}), false);
});

test('addressed state accumulates across writes and the directive names what is left', () => {
  const parts = extractGoalParts(PROOF_GOAL);
  let addressed = addressedGoalPartsAfterWrite(parts, [], 
    {type: 'create', path: 'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql', text: 'create or replace function claim_video_jobs() returns void language sql as $ select 1 $;'});
  assert.deepEqual(missingGoalParts(parts, addressed).map(part => part.number), [2, 3]);
  const directive = goalPartsDirective(parts, addressed);
  assert.match(directive, /GOAL PARTS STILL UNADDRESSED/);
  assert.match(directive, /runClaimedVideoJob/);
  addressed = addressedGoalPartsAfterWrite(parts, addressed,
    {type: 'replace', path: 'lib/video/process-video-job.ts', text: 'await enforceMediaQuality(existing);'});
  addressed = addressedGoalPartsAfterWrite(parts, addressed,
    {type: 'create', path: 'tests/worker/paris-video-inspection.test.mjs', text: 'tests the inspection branch in process-video-job'});
  assert.deepEqual(missingGoalParts(parts, addressed), []);
  assert.equal(goalPartsDirective(parts, addressed), '');
});

test('COMPLIANCE SEQUENCE: a repair that works the parts in order passes both completion gates', () => {
  // Mirrors the engineer's completion composition: the generic
  // deliverable gate (missingRepairDeliverables) AND the goal-part
  // gate must both be satisfied before a repair may be staged.
  const parts = extractGoalParts(PROOF_GOAL);
  const changedFiles = new Set();
  const newTests = new Set();
  let addressed = new Set();
  const write = (entry, isTest = false) => {
    changedFiles.add(entry.path);
    if (isTest) newTests.add(entry.path);
    addressed = addressedGoalPartsAfterWrite(parts, addressed, entry);
  };
  const gatesPass = () => !missingRepairDeliverables(changedFiles, newTests) &&
    missingGoalParts(parts, addressed).length === 0;

  assert.equal(gatesPass(), false);
  // The historical failure shape: writes happen, but none address a
  // declared part (an unrelated edit + its test) — the generic gate
  // passes, the goal-part gate still refuses.
  write({type: 'replace', path: 'lib/video/review.ts', text: 'export const x = 1;'});
  write({type: 'create', path: 'tests/worker/paris-unrelated.test.mjs', text: 'test()'}, true);
  assert.equal(missingRepairDeliverables(changedFiles, newTests), false);
  assert.equal(gatesPass(), false);
  // Working the declared parts in the goal's own order opens the gate.
  write({type: 'create', path: 'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql', text: 'create or replace function claim_video_jobs() returns void language sql as $ select 1 $;'});
  assert.equal(gatesPass(), false);
  write({type: 'replace', path: 'lib/video/process-video-job.ts',
    text: 'if (claimed.video_url) await enforceMediaQuality(claimed); // top of runClaimedVideoJob'});
  assert.equal(gatesPass(), false);
  write({type: 'create', path: 'tests/worker/paris-video-inspection.test.mjs', text: 'tests the inspection branch in process-video-job'}, true);
  assert.equal(gatesPass(), true);
});

test('fallback never binds a diagnostic findings list whose prose mentions repair (review probe B1)', () => {
  const diagnosticGoal = [
    'The workflow run failed again.',
    'The previous repair attempt failed checks. Outstanding repair findings:',
    '1. lib/video/review.ts exports the wrong symbol renderReview',
    '2. lib/video/upload.ts is missing the enforceUploadQuality call',
    'Investigate and resolve.',
  ].join('\n');
  assert.deepEqual(extractGoalParts(diagnosticGoal), []);
});

test('fallback requires at least two numbered items (review probe B1)', () => {
  const single = [
    'Do the work.',
    'REQUIRED CHANGES:',
    '1. Edit lib/video/review.ts to call renderReview correctly',
  ].join('\n');
  assert.deepEqual(extractGoalParts(single), []);
});

test('fallback selects the run with the most items, not the most prose lines (review probe B1)', () => {
  const skewed = [
    'Context:',
    '1. lib/video/review.ts was read during triage',
    'and it exports a component',
    'and the component renders a player',
    'and the player has controls',
    'and the controls include a slider',
    'and the slider seeks',
    'FIX:',
    '1. Edit lib/video/review.ts to call renderReview correctly',
    '2. Edit lib/video/upload.ts to call enforceUploadQuality before saving',
  ].join('\n');
  const parts = extractGoalParts(skewed);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map(p => p.paths[0]), ['lib/video/review.ts', 'lib/video/upload.ts']);
});

test('immutable prompt uses owner part numbers; one corrective completion per remaining set fits the write limit', async () => {
  const {outstandingGoalTurn} = await import('../../lib/devstudio/paris-goal-parts.mjs');
  const parts = extractGoalParts(PROOF_GOAL);
  const first = outstandingGoalTurn(parts, new Set([0]), undefined, 2, 6);
  assert.deepEqual(first, {numbers:[2,3],signature:'2,3',mayCorrect:true});
  assert.ok(JSON.stringify(first.numbers).length < 10);
  assert.equal(outstandingGoalTurn(parts, [0], first.signature, 2, 6).mayCorrect,false);
  assert.equal(outstandingGoalTurn(parts, [0,1], first.signature, 3, 6).mayCorrect,true);
  assert.equal(outstandingGoalTurn(parts, [0,1], first.signature, 6, 6).mayCorrect,false);
  assert.equal(outstandingGoalTurn(parts, [0,1,2], first.signature, 3, 6).mayCorrect,false);
});

test('a longer diagnostic list cannot hide a shorter required fix list',()=>{
 const parts=extractGoalParts('DIAGNOSTIC:\n1. one\n2. two\n3. three\nREQUIRED CHANGES:\n1. Edit lib/video/review.ts to call renderReview\n2. Tests: unit coverage for renderReview');
 assert.equal(parts.length,2);
 assert.equal(parts[0].paths[0],'lib/video/review.ts');
});
test('incidental field names cannot satisfy declared source or test artifacts',()=>{
 const parts=extractGoalParts(PROOF_GOAL);
 assert.equal(goalPartAddressedByWrite(parts[1],{type:'replace',path:'lib/video/process-video-job.ts',text:'const video_url = "unrelated";'}),false);
 assert.equal(goalPartAddressedByWrite(parts[2],{type:'create',path:'tests/worker/unrelated.test.mjs',text:'test("video_url",()=>{});'},parts),false);
});

test('a declared migration part binds even when it omits the word "new" (planner-target gap R2-G1)', () => {
  // Before the fix this part classified as a prose source part, named no
  // file path, and was filtered out of the gate entirely: completion
  // never accounted for the migration the owner asked for.
  const goal = 'FIX (bounded):\n' +
    '1. Migration revising claim_video_jobs: add an inspection candidate class.\n' +
    '2. Tests: unit coverage for the inspection branch';
  const parts = extractGoalParts(goal);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].kind, 'migration');
  assert.deepEqual(missingGoalParts(parts, []).map(part => part.number), [1, 2]);
  const addressed = addressedGoalPartsAfterWrite(parts, [],
    {type: 'create', path: 'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql',
     text: 'create or replace function claim_video_jobs() returns void language sql as $$ select 1 $$;'});
  assert.deepEqual(missingGoalParts(parts, addressed).map(part => part.number), [2]);
});

test('a migration-mentioning source part that names its file stays a source part', () => {
  const parts = extractGoalParts('FIX (bounded):\n' +
    '1. Update the migration runner in lib/db/migrate.ts to log claim failures\n' +
    '2. Tests: unit coverage for the runner logging');
  assert.equal(parts[0].kind, 'source');
  assert.deepEqual(parts[0].paths, ['lib/db/migrate.ts']);
});

test('a migration uses the first named target before later supporting code', () => {
  const [migration] = extractGoalParts('FIX (bounded):\n' +
    '1. New migration: revise claim_video_jobs to support `runClaimedVideoJob` inspection');
  assert.deepEqual(migration.primarySymbols, ['claim_video_jobs']);
  const path = 'supabase/migrations/20261206120000_claim_video_jobs.sql';
  assert.equal(goalPartAddressedByWrite(migration, {type: 'create', path,
    text: 'alter function public.claim_video_jobs() stable;'}), true);
  assert.equal(goalPartAddressedByWrite(migration, {type: 'create', path,
    text: 'select runClaimedVideoJob();'}), false);
});

test('a pathless request to test a migration is fulfilled by a regression test', () => {
  for (const wording of ['Regression test for the migration path', 'Add a regression test for the migration path',
    'Write tests for the new migration']) {
    const parts = extractGoalParts('FIX (bounded):\n' +
      '1. New migration: revise claim_video_jobs.\n' +
      '2. ' + wording + ' that backs claim_video_jobs');
    assert.deepEqual(parts.map(part => part.kind), ['migration', 'test']);
    assert.equal(goalPartAddressedByWrite(parts[1], {type: 'create',
      path: 'tests/worker/claim-video-jobs.test.mjs', text: 'claim_video_jobs'}, parts), true);
  }
});

test('a tests directory path remains bound to the named file', () => {
  const [part] = extractGoalParts('FIX (bounded):\n1. tests/worker/migration.test.mjs: extend existing coverage');
  assert.equal(part.kind, 'source');
  assert.deepEqual(part.paths, ['tests/worker/migration.test.mjs']);
});

test('a migration part whose subject follows the colon is not addressed by an unrelated migration (planner-target gap R2-G2)', () => {
  // Before the fix the subject came only from the text before the colon,
  // so this part had no subject symbol and ANY migration create — even a
  // wholly unrelated one — counted as addressing it.
  const goal = 'FIX (bounded):\n' +
    '1. New migration: revise claim_video_jobs to add an inspection candidate class.\n' +
    '2. Tests: unit coverage for the inspection branch';
  const [migration] = extractGoalParts(goal);
  assert.equal(migration.kind, 'migration');
  assert.deepEqual(migration.primarySymbols, ['claim_video_jobs']);
  assert.equal(goalPartAddressedByWrite(migration,
    {type: 'create', path: 'supabase/migrations/20261206090000_unrelated.sql', text: 'create table zzz (id int);'}), false);
  assert.equal(goalPartAddressedByWrite(migration,
    {type: 'create', path: 'supabase/migrations/20261206090000_claim_video_jobs_inspection.sql',
     text: 'create or replace function claim_video_jobs() returns void language sql as $$ select 1 $$;'}), true);
});

test('every declared part gates completion, including beyond the twelfth (planner-target gap R2-G3)', () => {
  // Before the fix extraction silently truncated at 12 parts, so a
  // thirteenth declared part could remain unaddressed at completion.
  const items = Array.from({length: 13}, (_, i) =>
    `${i + 1}. Edit lib/video/file${i + 1}.ts to call handler${i + 1}Fn`).join('\n');
  const parts = extractGoalParts('FIX (bounded):\n' + items);
  assert.equal(parts.length, 13);
  let addressed = new Set();
  for (let i = 0; i < 12; i += 1) {
    addressed = addressedGoalPartsAfterWrite(parts, addressed,
      {type: 'replace', path: `lib/video/file${i + 1}.ts`, text: `handler${i + 1}Fn();`});
  }
  assert.deepEqual(missingGoalParts(parts, addressed).map(part => part.number), [13]);
});
