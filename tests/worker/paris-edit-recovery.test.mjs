import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnchoredRepairEdit,
  barredEditLines,
  barredEditMatch,
  barredRepeatTripped,
  checkReplaceBudget,
  clearBarredEditsForPath,
  clearReplaceHistoryForPath,
  initialBarredEditState,
  initialStrategyStopState,
  normalizeBarredEditState,
  recordBarredEdit,
  recordBarredRepeat,
  recordStrategyStop,
  replaceActionKey,
  seedBarredEditsFromHistory,
  strategyBreakerTripped,
  BARRED_REPEAT_LIMIT,
  STRATEGY_STOP_LIMIT,
} from '../../lib/devstudio/paris-edit-recovery.mjs';

// The proof-attempt-1 failure (2026-12-01): the planner's exact block
// never matched lib/video/process-video-job.ts and was repeated 8 times.
// The anchored fallback exists for blocks that drifted only in
// whitespace — the usual excerpt-copy failure.

test('anchored replace applies a block whose indentation drifted', () => {
  const source = 'function f() {\n    const a = 1;\n    return a;\n}\n';
  const original = '  const a = 1;\n  return a;';
  const result = applyAnchoredRepairEdit(source, original, '    const a = 2;\n    return a + 1;');
  assert.deepEqual(result, {
    ok: true,
    via: 'anchored',
    content: 'function f() {\n    const a = 2;\n    return a + 1;\n}\n',
  });
});

test('anchored replace tolerates trailing-whitespace drift and preserves surrounding bytes', () => {
  const source = 'head\n  keep();   \ntail\n';
  const result = applyAnchoredRepairEdit(source, 'keep();', 'keep(1);');
  assert.deepEqual(result, {ok: true, via: 'anchored', content: 'head\nkeep(1);\ntail\n'});
});

test('anchored replace spans blank lines inside the block', () => {
  const source = 'a\n\n  b\nc\n';
  const result = applyAnchoredRepairEdit(source, 'a\n\nb', 'x\n\ny');
  assert.deepEqual(result, {ok: true, via: 'anchored', content: 'x\n\ny\nc\n'});
});

test('anchored replace fails closed when the span is absent or ambiguous', () => {
  assert.deepEqual(applyAnchoredRepairEdit('a\nb\n', 'zzz', 'x'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
  assert.deepEqual(applyAnchoredRepairEdit('  dup\nmid\n  dup\n', 'dup', 'x'),
    {ok: false, reason: 'SOURCE_BLOCK_AMBIGUOUS'});
});

test('anchored replace rejects invalid operands like the exact editor', () => {
  assert.equal(applyAnchoredRepairEdit('abc', '', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', '   \n  ', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', 'a\u0000b', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', 'b', 'x\uD800').reason, 'INVALID_EXACT_EDIT');
});

test('replace identity is path + old block, independent of replacement text', () => {
  const a = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'NEW'});
  const b = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'OTHER'});
  const c = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD2', replacement: 'NEW'});
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(replaceActionKey({type: 'read', path: 'lib/x.ts'}), null);
  assert.equal(replaceActionKey(null), null);
});

test('replace budget escalates apply -> redirect -> stop for identical blocked edits', () => {
  const action = {type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'NEW'};
  const key = replaceActionKey(action);
  assert.deepEqual(checkReplaceBudget([], action), {decision: 'apply', key, prior: 0});
  assert.deepEqual(checkReplaceBudget([key], action), {decision: 'redirect', key, prior: 1});
  assert.deepEqual(checkReplaceBudget([key, key], action), {decision: 'stop', key, prior: 2});
  assert.deepEqual(checkReplaceBudget([key, key], {type: 'read', path: 'lib/x.ts'}),
    {decision: 'not-replace', key: null, prior: 0});
});

test('clearing a path removes only that path\u2019s blocked-edit history', () => {
  const mine = replaceActionKey({type: 'replace', path: 'lib/a.ts', old: 'X', replacement: 'Y'});
  const sibling = replaceActionKey({type: 'replace', path: 'lib/a.ts2', old: 'X', replacement: 'Y'});
  const other = replaceActionKey({type: 'replace', path: 'lib/b.ts', old: 'X', replacement: 'Y'});
  assert.deepEqual(clearReplaceHistoryForPath([mine, sibling, other], 'lib/a.ts'), [sibling, other]);
});

test('anchored replacement preserves CRLF, including the final span terminator', () => {
  const source = 'head\r\n  a();\r\n  b();\r\ntail\r\n';
  assert.deepEqual(applyAnchoredRepairEdit(source, 'a();\nb();', '  c();\n  d();'), {
    ok: true, via: 'anchored', content: 'head\r\n  c();\r\n  d();\r\ntail\r\n',
  });
});

test('anchored replacement normalizes CRLF proposals to an LF source', () => {
  assert.equal(applyAnchoredRepairEdit('head\n  a();\ntail\n', 'a();', '  c();\r\n  d();').content,
    'head\n  c();\n  d();\ntail\n');
});

test('anchored replacement rejects a mixed-ending span', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();\r\n  b();\ntail\n', 'a();\nb();', 'c();'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
});

test('anchored replacement uses preceding CRLF at an unterminated EOF', () => {
  assert.equal(applyAnchoredRepairEdit('head\r\n  a();', 'a();', '  c();\n  d();').content,
    'head\r\n  c();\r\n  d();');
});

test('anchored replacement rejects bare carriage returns', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();\ntail\n', 'a();', 'c();\rd();'),
    {ok: false, reason: 'INVALID_EXACT_EDIT'});
});

// Strategy circuit breaker (PARIS RECOVERY, 2026-12-05): the fresh proof
// proposed the same blocked replace for 39 of 40 turns because a 'stop'
// decision only produced an observation the planner could ignore.
test('strategy breaker counts only stop decisions', () => {
  let state = initialStrategyStopState();
  state = recordStrategyStop(state, 'apply');
  state = recordStrategyStop(state, 'redirect');
  state = recordStrategyStop(state, 'not-replace');
  assert.deepEqual(state, {stops: 0});
  assert.equal(strategyBreakerTripped(state), false);
  state = recordStrategyStop(state, 'stop');
  assert.deepEqual(state, {stops: 1});
});

test('strategy breaker trips exactly at the stop limit', () => {
  let state = initialStrategyStopState();
  for (let i = 0; i < STRATEGY_STOP_LIMIT - 1; i++) state = recordStrategyStop(state, 'stop');
  assert.equal(strategyBreakerTripped(state), false);
  state = recordStrategyStop(state, 'stop');
  assert.equal(strategyBreakerTripped(state), true);
});

test('strategy breaker trips on the proof sequence of repeated blocked edits', () => {
  // One edit proposed repeatedly: apply (first block) -> redirect (second)
  // -> stop, stop, stop. The third stop must trip the breaker so the repair
  // settles as PARIS_PLANNER_STRATEGY_EXHAUSTED instead of burning 40 turns.
  const history = [];
  const action = {type: 'replace', path: 'lib/video/process-video-job.ts', old: 'tail();', replacement: 'tail(1);'};
  let state = initialStrategyStopState();
  const decisions = [];
  for (let i = 0; i < 5; i++) {
    const budget = checkReplaceBudget(history, action);
    decisions.push(budget.decision);
    if (budget.decision === 'stop') state = recordStrategyStop(state, budget.decision);
    if (budget.key) history.push(budget.key);
  }
  assert.deepEqual(decisions, ['apply', 'redirect', 'stop', 'stop', 'stop']);
  assert.equal(strategyBreakerTripped(state), true);
});

test('strategy breaker tolerates malformed persisted state', () => {
  assert.deepEqual(recordStrategyStop(undefined, 'stop'), {stops: 1});
  assert.deepEqual(recordStrategyStop({stops: 'x'}, 'stop'), {stops: 1});
  assert.deepEqual(recordStrategyStop({stops: -2}, 'apply'), {stops: 0});
  assert.equal(strategyBreakerTripped(undefined), false);
  assert.equal(strategyBreakerTripped({stops: 'x'}), false);
});

// Barred-edit registry (PARIS RECOVERY, 2026-12-06): the fresh proof's
// attempts 1 and 2 both re-proposed one fabricated tail-anchored replace
// until an advisory mechanism settled them. The historical proposal,
// verbatim from the attempt-2 checkpoint's editHistory (the key's old
// block — it splices the wrapper's own call line above the export
// signature; the file's real bytes there are a finally block):
const PROOF_PATH = 'lib/video/process-video-job.ts';
const PROOF_OLD = 'await runClaimedVideoJob(job);\n}\n\nexport async function processClaimedVideoJob(job: VideoJob): Promise<void> {\n  // Canonical Course Builder lesson media never uses the paid-inference\n  // authorization gateway. Subscription-licensed Envato/repository media and\n  // the configured professional narration/render pipeline execute directly.\n  await runClaimedVideoJob(job);\n}\n';
// Attempt 1 also emitted the same block with a hallucinated function
// name (processVideoJob) — a separate budget key for the same region.
const PROOF_OLD_VARIANT = PROOF_OLD.replace('processClaimedVideoJob', 'processVideoJob');
const proofAction = (old = PROOF_OLD) => ({type: 'replace', path: PROOF_PATH, old, replacement: 'REPLACEMENT'});

/** The engineer's replace-path composition, at decision level: barred
 * check first (no execution, no strategy stop), then the replace
 * budget; a 'stop' bars the edit; a non-barred, non-stopped proposal
 * executes (and, for the historical edits, blocks). */
function simulateProposals(proposals, initial = {}) {
  let editHistory = [...(initial.editHistory ?? [])];
  let strategyStop = initial.strategyStop ?? initialStrategyStopState();
  let barredEdits = seedBarredEditsFromHistory(initial.barredEdits ?? initialBarredEditState(), editHistory);
  let executions = 0;
  const outcomes = [];
  for (const action of proposals) {
    if (barredEditMatch(barredEdits, action)) {
      barredEdits = recordBarredRepeat(barredEdits);
      if (barredRepeatTripped(barredEdits)) { outcomes.push('settled:PARIS_PLANNER_BARRED_EDIT_REPEAT'); break; }
      outcomes.push('barred-reject');
      continue;
    }
    const budget = checkReplaceBudget(editHistory, action);
    if (budget.decision === 'stop') {
      strategyStop = recordStrategyStop(strategyStop, budget.decision);
      barredEdits = recordBarredEdit(barredEdits, action);
      if (strategyBreakerTripped(strategyStop)) { outcomes.push('settled:PARIS_PLANNER_STRATEGY_EXHAUSTED'); break; }
      outcomes.push('stop-reject');
      continue;
    }
    executions += 1;
    if (budget.key) editHistory.push(budget.key);
    outcomes.push('executed-blocked:' + budget.decision);
  }
  return {outcomes, executions, editHistory, strategyStop, barredEdits};
}

test('barred registry records an edit once and matches it by key', () => {
  let state = recordBarredEdit(initialBarredEditState(), proofAction());
  state = recordBarredEdit(state, proofAction());
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].path, PROOF_PATH);
  assert.equal(barredEditMatch(state, proofAction()).via, 'key');
  assert.equal(barredEditMatch(state, {type: 'read', path: PROOF_PATH}), null);
  assert.equal(barredEditMatch(state, proofAction('completely\ndifferent\nblock\nof\nlines\nhere')), null);
});

test('barred registry matches line-overlap variants but not other paths or tiny blocks', () => {
  const state = recordBarredEdit(initialBarredEditState(), proofAction());
  // The hallucinated-name variant shares 7 of 8 lines with the barred block.
  assert.equal(barredEditMatch(state, proofAction(PROOF_OLD_VARIANT)).via, 'variant');
  // Same block on a different path is a different edit.
  assert.equal(barredEditMatch(state, {...proofAction(), path: 'lib/video/other.ts'}), null);
  // A block with < 3 distinctive lines only ever matches by exact key.
  const tiny = recordBarredEdit(initialBarredEditState(), {type: 'replace', path: 'lib/a.ts', old: 'one\ntwo', replacement: 'x'});
  assert.equal(barredEditMatch(tiny, {type: 'replace', path: 'lib/a.ts', old: 'one\ntwo', replacement: 'y'}).via, 'key');
  assert.equal(barredEditMatch(tiny, {type: 'replace', path: 'lib/a.ts', old: 'one\nthree', replacement: 'y'}), null);
});

test('barred repeats trip at the limit and clearing a path keeps the counter', () => {
  let state = recordBarredEdit(initialBarredEditState(), proofAction());
  for (let i = 0; i < BARRED_REPEAT_LIMIT - 1; i++) state = recordBarredRepeat(state);
  assert.equal(barredRepeatTripped(state), false);
  state = recordBarredRepeat(state);
  assert.equal(barredRepeatTripped(state), true);
  const cleared = clearBarredEditsForPath(state, PROOF_PATH);
  assert.equal(cleared.entries.length, 0);
  assert.equal(cleared.repeats, BARRED_REPEAT_LIMIT);
  assert.equal(barredEditMatch(cleared, proofAction()), null);
});

test('barred registry tolerates malformed persisted state', () => {
  assert.deepEqual(normalizeBarredEditState(undefined), {entries: [], repeats: 0});
  assert.deepEqual(normalizeBarredEditState({entries: [{key: 1}, null, {key: 'k', path: 'p', lines: ['a', 2]}], repeats: -1}),
    {entries: [{key: 'k', path: 'p', lines: ['a']}], repeats: 0});
  assert.equal(barredRepeatTripped(undefined), false);
  assert.deepEqual(recordBarredRepeat(undefined), {entries: [], repeats: 1});
});

test('seeding bars only edits already blocked at least twice', () => {
  const key = replaceActionKey(proofAction());
  const other = replaceActionKey({type: 'replace', path: 'lib/b.ts', old: 'X', replacement: 'Y'});
  const seeded = seedBarredEditsFromHistory(initialBarredEditState(), [key, other, key, 'not-a-key', 42]);
  assert.equal(seeded.entries.length, 1);
  assert.equal(seeded.entries[0].key, key);
  assert.equal(barredEditMatch(seeded, proofAction()).via, 'key');
  // Idempotent, and an already-barred entry is not duplicated.
  assert.equal(seedBarredEditsFromHistory(seeded, [key, key]).entries.length, 1);
});

test('REPLAY attempt 2 sequence: the identical edit executes at most twice, then bars and settles with the new cause', () => {
  // Fresh proof attempt 2 (2026-12-06) re-proposed the attempt-1 edit
  // verbatim. Under the old composition it executed twice, was rejected
  // twice more, and settled PARIS_PLANNER_STRATEGY_EXHAUSTED at 3 stops.
  const result = simulateProposals(Array.from({length: 6}, () => proofAction()));
  assert.deepEqual(result.outcomes, [
    'executed-blocked:apply',
    'executed-blocked:redirect',
    'stop-reject',
    'barred-reject',
    'settled:PARIS_PLANNER_BARRED_EDIT_REPEAT',
  ]);
  assert.equal(result.executions, 2);
  // The new cause fires before the strategy breaker (1 stop recorded).
  assert.deepEqual(result.strategyStop, {stops: 1});
  assert.equal(strategyBreakerTripped(result.strategyStop), false);
});

test('REPLAY attempt 1 sequence: two hallucinated variants of one block are each capped at two executions', () => {
  // Attempt 1's rebased editHistory held the claimed-name key once and
  // the hallucinated-name key twice; the planner kept alternating them.
  const sequence = [PROOF_OLD, PROOF_OLD_VARIANT, PROOF_OLD_VARIANT, PROOF_OLD,
    PROOF_OLD, PROOF_OLD_VARIANT, PROOF_OLD, PROOF_OLD_VARIANT]
    .map(old => proofAction(old));
  const result = simulateProposals(sequence);
  assert.equal(result.executions, 4);
  const perKey = {};
  for (const key of result.editHistory) perKey[key] = (perKey[key] ?? 0) + 1;
  assert.deepEqual(Object.values(perKey).sort(), [2, 2]);
  assert.equal(result.outcomes.at(-1), 'settled:PARIS_PLANNER_BARRED_EDIT_REPEAT');
});

test('REPLAY rebased attempt: a checkpoint carrying the blocked history bars the edit before any execution', () => {
  // The real attempt-3 inheritance: attempt 2's checkpoint carries
  // editHistory [K, K] and a strategyStop already at the old limit.
  // Seeding bars K at load, so the barred path — checked before the
  // budget — settles with the new cause and the edit never executes.
  const key = replaceActionKey(proofAction());
  const result = simulateProposals([proofAction(), proofAction(), proofAction()], {
    editHistory: [key, key],
    strategyStop: {stops: STRATEGY_STOP_LIMIT},
  });
  assert.deepEqual(result.outcomes, ['barred-reject', 'settled:PARIS_PLANNER_BARRED_EDIT_REPEAT']);
  assert.equal(result.executions, 0);
  assert.deepEqual(result.strategyStop, {stops: STRATEGY_STOP_LIMIT});
});

test('a boilerplate-sharing different edit to the same path is NOT barred (review probe B2)', () => {
  const barredOld = [
    'export async function tail(job) {',
    '  await runJob(job);',
    '  const x = 1;',
    '  return x;',
    '}',
  ].join('\n');
  const differentOld = [
    'export async function tail(job) {',
    '  await runJob(job);',
    '  const y = 2;',
    '  return y;',
    '}',
  ].join('\n');
  let state = recordBarredEdit(initialBarredEditState(),
    {type: 'replace', path: 'lib/video/process-video-job.ts', old: barredOld, replacement: 'z'});
  // The exact edit and its hallucinated-name variant stay barred...
  assert.equal(barredEditMatch(state,
    {type: 'replace', path: 'lib/video/process-video-job.ts', old: barredOld, replacement: 'z'})?.via, 'key');
  // ...but the genuinely different edit sharing only scaffolding lines
  // (signature + shared call + brace: 2 of 4 distinctive lines = 0.5)
  // must not match.
  assert.equal(barredEditMatch(state,
    {type: 'replace', path: 'lib/video/process-video-job.ts', old: differentOld, replacement: 'z'}), null);
  // Structural lines never enter the fingerprint at all.
  assert.ok(!barredEditLines({type: 'replace', path: 'p', old: barredOld}).includes('}'));
});

test('current unique literal corrects an overlapping failed anchor without a second source read', async () => {
  const {checkBarredEditSource} = await import('../../lib/devstudio/paris-edit-recovery.mjs');
  const actual = 'export const approvedHandler = true;\nexport const checkEvidence = true;';
  const missing = actual + '\nreturn aMissingSymbol();';
  const action = old => ({type: 'replace', path: 'lib/example.ts', old, replacement: '// corrected'});
  const registry = recordBarredEdit(initialBarredEditState(), action(missing));
  let reads = 0;
  const read = async path => { assert.equal(path, 'lib/example.ts'); reads++; return {content: actual}; };
  const exact = await checkBarredEditSource(registry, action(missing), read);
  assert.equal(exact.barred.via, 'key');
  assert.equal(reads, 0);
  const corrected = await checkBarredEditSource(registry, action(actual), read);
  assert.equal(corrected.barred, null);
  assert.equal(corrected.edit.content, '// corrected');
  assert.equal(corrected.source.content, actual);
  assert.equal(reads, 1);
  const ambiguous = await checkBarredEditSource(registry, action(actual), async () => ({content: actual+'\n'+actual}));
  assert.equal(ambiguous.barred.via, 'variant');
  assert.equal(ambiguous.edit, null);
  await assert.rejects(checkBarredEditSource(registry, action(actual), async () => {throw Error('unauthorized path');}), /unauthorized path/);
});

test('an admitted zero-write generation restores rejection evidence only and tolerates an interrupted new checkpoint', async () => {
  const {barredEditsForAdmittedRebase} = await import('../../lib/devstudio/paris-edit-recovery.mjs');
  const action = proofAction();
  const key = replaceActionKey(action);
  const previous = {writes:0, commits:[], changedFiles:[], editHistory:[key,key], barredEdits:{entries:[],repeats:1}, verifiedSourceRead:true};
  const history = [{event:'unmodified-planner-generation-rebased',attempt:3,checkpoint:previous}];
  const restored = barredEditsForAdmittedRebase(JSON.parse(JSON.stringify(history)), 3);
  assert.equal(barredEditMatch(restored,action).via,'key');
  assert.equal(restored.repeats,1);
  assert.deepEqual(Object.keys(restored).sort(), ['entries','repeats']);
  assert.equal(barredEditsForAdmittedRebase(history,2),undefined);
  assert.equal(barredEditsForAdmittedRebase([{...history[0],checkpoint:{...previous,writes:1}}],3),undefined);
});

test('a rejected exact anchor is rechecked against the new base after a zero-write rebase', async () => {
  const {barredEditsForAdmittedRebase, checkBarredEditSource} = await import('../../lib/devstudio/paris-edit-recovery.mjs');
  const action = proofAction();
  const key = replaceActionKey(action);
  const oldBase = 'a'.repeat(40);
  const newBase = 'b'.repeat(40);
  const checkpoint = {baseSha: oldBase, headSha: oldBase, writes: 0, changedFiles: [], commits: [], editHistory: [key, key]};
  const history = [{event: 'unmodified-planner-generation-rebased', attempt: 2, checkpoint}];
  const recoverAt = base => seedBarredEditsFromHistory(
    JSON.parse(JSON.stringify(barredEditsForAdmittedRebase(history, 2, base))), []);
  const same = await checkBarredEditSource(recoverAt(oldBase), action, () => assert.fail('same base needs no read'));
  assert.equal(same.barred.via, 'key');
  let reads = 0;
  const restored = recoverAt(newBase);
  const retry = await checkBarredEditSource(restored, action, async path => {
    assert.equal(path, action.path);
    reads++;
    return {content: action.old, sha: 'c'.repeat(40)};
  });
  assert.equal(reads, 1);
  assert.equal(retry.barred, null);
  assert.equal(retry.edit.content, action.replacement);
  for (const content of ['', action.old + action.old]) {
    const failed = await checkBarredEditSource(restored, action, async () => ({content}));
    assert.equal(failed.barred.via, 'key');
    assert.equal(failed.edit, null);
  }
  await assert.rejects(checkBarredEditSource(restored, action, async () => {throw Error('source unavailable');}), /source unavailable/);
});

test('a larger distinct anchor is not barred merely by containing a short rejected block',()=>{
 const action=old=>({type:'replace',path:'lib/example.ts',old,replacement:'fixed'});
 const short='await inspect(job);\nawait verify(job);';
 const state=recordBarredEdit(initialBarredEditState(),action(short));
 assert.equal(barredEditMatch(state,action(short+'\nconst uniqueA = true;\nconst uniqueB = true;\nconst uniqueC = true;')),null);
});
test('inherited rejected anchor admits a unique indented span but not ambiguous source',async()=>{
 const {checkBarredEditSource}=await import('../../lib/devstudio/paris-edit-recovery.mjs');
 const action={type:'replace',path:'lib/example.ts',old:'  await inspect(job);\n  await verify(job);',replacement:'    await repair(job);'};
 const state=recordBarredEdit(initialBarredEditState(),action);
 state.entries[0].recheckSource=true;
 const actual='    await inspect(job);\n    await verify(job);';
 const accepted=await checkBarredEditSource(state,action,async()=>({content:actual}));
 assert.equal(accepted.barred,null);
 assert.equal(accepted.edit.content,action.replacement);
 const rejected=await checkBarredEditSource(state,action,async()=>({content:actual+'\n'+actual}));
 assert.ok(rejected.barred);
});

test('grounded anchor: hallucinated short anchor is ungrounded, real lines grounded', async () => {
  const {groundedReplaceAnchor, anchorExistsInSource} = await import('../../lib/devstudio/paris-edit-recovery.mjs');
  const path = 'apps/marketing/app/store/ai-team/page.tsx';
  const excerpt = "const tools = [\n  { name: 'PARIS', check: '✓' },\n];";
  const excerpts = [{path, sha: 'a'.repeat(40), excerpt}];
  assert.equal(groundedReplaceAnchor({type:'replace',path,old:'tool 8',replacement:''}, excerpts).grounded, false);
  assert.equal(groundedReplaceAnchor({type:'replace',path,old:"{ name: 'PARIS', check: '✓' },",replacement:'x'}, excerpts).grounded, true);
  assert.equal(groundedReplaceAnchor({type:'replace',path:'lib/other.ts',old:'tool 8',replacement:''}, excerpts).reason, 'NO_VERIFIED_EXCERPT');
  assert.equal(anchorExistsInSource(excerpt, {type:'replace',path,old:'tool 8',replacement:''}), false);
  assert.equal(anchorExistsInSource(excerpt, {type:'replace',path,old:"check: '✓'",replacement:"check: ''"}), true);
});
