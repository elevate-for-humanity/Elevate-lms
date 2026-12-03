import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';
import {
  applyAnchoredRepairEdit,
  checkReplaceBudget,
  correctiveSourceSpan,
  decodeLiteralEscapedBlock,
  literalEscapeCandidates,
  normalizeEscapedProposal,
  replaceActionKey,
} from '../../lib/devstudio/paris-edit-recovery.mjs';

// Proof attempt 2 (2026-12-03) convicted the planner's proposal
// fidelity. The checkpoint's editHistory for row 76f49877 recorded the
// intended block for lib/video/process-video-job.ts in two forms: the
// correctly decoded text below, and a mixed form in which most line
// breaks are the two literal characters "\n" — transcribed from the
// JSON-serialized prompt, where real breaks appear escaped. The mixed
// form can never byte-match, keyed the replace budget separately from
// the clean form, and the bare SOURCE_BLOCK_NOT_FOUND observation gave
// the planner nothing to correct from, so it regenerated the same
// block for 39 turns and burned the planning deadline with 0 writes.

const CORRECT_BLOCK =
  'await runClaimedVideoJob(job);\n}\n\n' +
  'export async function processClaimedVideoJob(job: VideoJob): Promise<void> {\n' +
  '  // Canonical Course Builder lesson media never uses the paid-inference\n' +
  '  // authorization gateway. Subscription-licensed Envato/repository media and\n' +
  '  // the configured professional narration/render pipeline execute directly.\n' +
  '  await runClaimedVideoJob(job);\n}\n';

// The attempt-2 transcription artifact: the first line break stays
// real, the remaining breaks are emitted as literal "\n" sequences.
function mixedEscape(text) {
  let seen = false;
  return text.replace(/\n/g, () => {
    if (!seen) { seen = true; return '\n'; }
    return '\\n';
  });
}

test('literal-escape decoding recovers the attempt-2 mixed form exactly', () => {
  const escaped = mixedEscape(CORRECT_BLOCK);
  assert.notEqual(escaped, CORRECT_BLOCK);
  assert.equal(decodeLiteralEscapedBlock(escaped), CORRECT_BLOCK);
  assert.equal(normalizeEscapedProposal(escaped), CORRECT_BLOCK);
  assert.equal(normalizeEscapedProposal(CORRECT_BLOCK), CORRECT_BLOCK);
});

test('literal-escape decoding refuses blocks that are not transcription artifacts', () => {
  // No backslash at all: nothing to decode.
  assert.equal(decodeLiteralEscapedBlock('const a = 1;\nreturn a;\n'), null);
  assert.equal(decodeLiteralEscapedBlock(''), null);
  assert.equal(decodeLiteralEscapedBlock(null), null);
  // Escapes that are content, not line breaks: decoding them exposes no
  // additional real line breaks, so the block is left byte-exact.
  const contentEscapes = 'line one\nconst marker = "\\\\n";\nline three\n';
  assert.equal(decodeLiteralEscapedBlock(contentEscapes), null);
  const windowsPath = 'const p = "C:\\\\temp";\nrun(p);\n';
  assert.equal(decodeLiteralEscapedBlock(windowsPath), null);
});

test('escaping variants of one intended edit share a single replace budget', () => {
  const path = 'lib/video/process-video-job.ts';
  const clean = {type: 'replace', path, old: CORRECT_BLOCK, replacement: 'A'};
  const escaped = {type: 'replace', path, old: mixedEscape(CORRECT_BLOCK), replacement: 'B'};
  assert.equal(replaceActionKey(escaped), replaceActionKey(clean));
  const history = [replaceActionKey(escaped), replaceActionKey(escaped)];
  // A third proposal of the same intended edit stops regardless of
  // which escaping variant the planner emits it in.
  assert.deepEqual(checkReplaceBudget(history, clean),
    {decision: 'stop', key: replaceActionKey(clean), prior: 2});
  assert.deepEqual(checkReplaceBudget(history, escaped),
    {decision: 'stop', key: replaceActionKey(clean), prior: 2});
});

test('escape candidates decode old and replacement in lockstep; clean proposals yield none', () => {
  const replacement = 'export async function b(): Promise<void> {\n  second();\n  third();\n}';
  const action = {
    type: 'replace', path: 'lib/x.ts',
    old: mixedEscape('export async function b(): Promise<void> {\n  second();\n}'),
    replacement: mixedEscape(replacement),
  };
  const candidates = literalEscapeCandidates(action);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].old, 'export async function b(): Promise<void> {\n  second();\n}');
  assert.equal(candidates[0].replacement, replacement);
  assert.deepEqual(literalEscapeCandidates(
    {type: 'replace', path: 'lib/x.ts', old: 'plain\nblock', replacement: 'new'}), []);
  assert.deepEqual(literalEscapeCandidates({type: 'read', path: 'lib/x.ts'}), []);
  assert.deepEqual(literalEscapeCandidates(null), []);
});

test('the corrected path makes an attempt-2-shaped edit succeed, byte-identical to the clean edit', () => {
  const source =
    'export async function a(): Promise<void> {\n  first();\n}\n\n' +
    'export async function b(): Promise<void> {\n  second();\n}\n';
  const oldCorrect = 'export async function b(): Promise<void> {\n  second();\n}';
  const replacement = 'export async function b(): Promise<void> {\n  second();\n  third();\n}';
  const action = {
    type: 'replace', path: 'lib/x.ts',
    old: mixedEscape(oldCorrect), replacement: mixedEscape(replacement),
  };
  // The raw escaped proposal fails both editors, exactly as in attempt 2.
  assert.equal(applyExactRepairEdit(source, action.old, action.replacement).reason,
    'SOURCE_BLOCK_NOT_FOUND');
  assert.equal(applyAnchoredRepairEdit(source, action.old, action.replacement).reason,
    'SOURCE_BLOCK_NOT_FOUND');
  // The decoded candidate is accepted only through the same unique
  // match, and produces exactly the clean edit's bytes.
  const [candidate] = literalEscapeCandidates(action);
  const viaCandidate = applyExactRepairEdit(source, candidate.old, candidate.replacement);
  assert.equal(viaCandidate.ok, true);
  assert.deepEqual(viaCandidate, applyExactRepairEdit(source, oldCorrect, replacement));
});

test('a decoded candidate still fails closed when its span is ambiguous', () => {
  const source = 'dup();\nmid();\ndup();\nsep();\ndup();\nmid();\ndup();\n';
  const [candidate] = literalEscapeCandidates(
    {type: 'replace', path: 'lib/x.ts', old: mixedEscape('dup();\nmid();\ndup();'), replacement: 'one();'});
  assert.ok(candidate);
  assert.equal(applyExactRepairEdit(source, candidate.old, candidate.replacement).reason,
    'SOURCE_BLOCK_AMBIGUOUS');
  assert.equal(applyAnchoredRepairEdit(source, candidate.old, candidate.replacement).reason,
    'SOURCE_BLOCK_AMBIGUOUS');
});

// The real tail of lib/video/process-video-job.ts: the export function
// is the file's LAST function; the lines the planner spliced in front
// of it ("await runClaimedVideoJob(job);\n}") are the function's own
// final lines, at the end of the file — not its prefix.
const FILE_TAIL = [
  '  } catch (error) {',
  '    throw error;',
  '  } finally {',
  '    if (heartbeatTimer) clearInterval(heartbeatTimer);',
  '  }',
  '}',
  '',
  'export async function processClaimedVideoJob(job: VideoJob): Promise<void> {',
  '  // Canonical Course Builder lesson media never uses the paid-inference',
  '  // authorization gateway. Subscription-licensed Envato/repository media and',
  '  // the configured professional narration/render pipeline execute directly.',
  '  await runClaimedVideoJob(job);',
  '}',
  '',
].join('\n');

test('corrective span shows the actual bytes that expose the attempt-2 splice', () => {
  // Neither editor can find the spliced block in the real arrangement.
  assert.equal(applyExactRepairEdit(FILE_TAIL, CORRECT_BLOCK, 'x').reason, 'SOURCE_BLOCK_NOT_FOUND');
  assert.equal(applyAnchoredRepairEdit(FILE_TAIL, CORRECT_BLOCK, 'x').reason, 'SOURCE_BLOCK_NOT_FOUND');
  const span = correctiveSourceSpan(FILE_TAIL, CORRECT_BLOCK);
  assert.ok(span);
  assert.equal(span.anchorLine, 8);
  // The fabricated adjacency is absent from the real bytes shown back.
  assert.equal(span.text.includes('await runClaimedVideoJob(job);\n}\n\nexport'), false);
  // The real arrangement is visible: the awaited call sits INSIDE the
  // export function, after its signature.
  const signatureAt = span.text.indexOf('export async function processClaimedVideoJob');
  const callAt = span.text.indexOf('\n  await runClaimedVideoJob(job);');
  assert.ok(signatureAt >= 0 && callAt > signatureAt);
});

test('corrective span fails closed without a unique distinctive anchor', () => {
  // Anchor line appears twice: no trustworthy span.
  const duplicated = FILE_TAIL + '\n' +
    'export async function processClaimedVideoJob(job: VideoJob): Promise<void> {\n}\n';
  assert.equal(correctiveSourceSpan(duplicated, CORRECT_BLOCK), null);
  // No proposed line exists in the source at all.
  assert.equal(correctiveSourceSpan(FILE_TAIL,
    'export async function somethingElseEntirely(): Promise<void> {\n  invented();\n}\n'), null);
  // Nothing distinctive enough to anchor on.
  assert.equal(correctiveSourceSpan(FILE_TAIL, '}\n}\n'), null);
  assert.equal(correctiveSourceSpan(FILE_TAIL, ''), null);
  assert.equal(correctiveSourceSpan(null, CORRECT_BLOCK), null);
});

// Contract: the controller wires the proposal-fidelity recovery — the
// decoded candidates are attempted only after the raw exact and
// anchored edits both miss, and a still-blocked edit answers with the
// file's actual current text instead of a bare NOT_FOUND.
const engineer = readFileSync(
  new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');

test('controller imports the proposal-fidelity helpers', () => {
  const importLine = engineer.split('\n').find(line => line.includes('paris-edit-recovery.mjs'));
  assert.ok(importLine);
  assert.match(importLine, /literalEscapeCandidates/);
  assert.match(importLine, /correctiveSourceSpan/);
  assert.match(importLine, /normalizeEscapedProposal/);
});

test('decoded candidates are attempted only after the raw anchored fallback misses', () => {
  const candidatesAt = engineer.indexOf('literalEscapeCandidates(action)');
  assert.ok(candidatesAt > 0);
  const anchoredAt = engineer.indexOf('applyAnchoredRepairEdit(current.content', candidatesAt - 2000);
  assert.ok(anchoredAt > 0 && anchoredAt < candidatesAt);
});

test('a still-blocked edit answers with the actual current text, not a bare NOT_FOUND', () => {
  assert.match(engineer, /ACTUAL CURRENT TEXT of /);
  assert.match(engineer, /correctiveSourceSpan\(current\.content, normalizeEscapedProposal\(action\.old\)\)/);
});

test('corrective span recovers actual text when the longest proposed line is stale', () => {
  const stale = CORRECT_BLOCK.replace(
    'export async function processClaimedVideoJob(job: VideoJob): Promise<void> {',
    'export async function processClaimedVideoJob(job: VideoJob, inventedOptions: NeverExisted): Promise<void> {');
  assert.equal(applyExactRepairEdit(FILE_TAIL, stale, 'x').reason, 'SOURCE_BLOCK_NOT_FOUND');
  assert.equal(applyAnchoredRepairEdit(FILE_TAIL, stale, 'x').reason, 'SOURCE_BLOCK_NOT_FOUND');
  const span = correctiveSourceSpan(FILE_TAIL, stale);
  assert.ok(span);
  assert.ok(span.text.includes('export async function processClaimedVideoJob(job: VideoJob): Promise<void> {'));
  assert.equal(span.text.includes('inventedOptions'), false);
});

test('corrective span skips absent lines but still refuses an ambiguous present anchor', () => {
  const source = 'first();\n  processCurrentEnrollment();\nsecond();\n  processCurrentEnrollment();\n';
  const proposal = 'an invented much longer line with no matching source whatsoever\nprocessCurrentEnrollment();\nfirst();';
  assert.equal(correctiveSourceSpan(source, proposal), null);
});

test('corrective span preserves actual bytes and line offsets with a stale longest line', () => {
  const source = 'before();\r\n  resolveCourse();\r\nafter();\r\n';
  const proposal = 'a longer line that the planner incorrectly reconstructed\nresolveCourse();';
  assert.deepEqual(correctiveSourceSpan(source, proposal), {
    anchorLine: 2, fromLine: 1, toLine: 4, text: source,
  });
});
