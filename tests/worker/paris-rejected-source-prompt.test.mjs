import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';
import {repairPlannerObservations, rememberVerifiedRepairSource} from '../../lib/devstudio/paris-source-evidence.mjs';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';
import {applyAnchoredRepairEdit, correctiveSourceSpan} from '../../lib/devstudio/paris-edit-recovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const path = 'lib/video/process-video-job.ts';
const sha = 'bff1e2608145df132f3cb37707337236b6951a79';
const header = 'export async function processClaimedVideoJob(job: VideoJob): Promise<void> {';
const exported = [header, '  // Canonical Course Builder lesson media never uses the paid-inference',
  '  // authorization gateway. Subscription-licensed Envato/repository media and',
  '  // the configured professional narration/render pipeline execute directly.',
  '  await runClaimedVideoJob(job);', '}'].join('\n');
const source = ['    throw error;', '  } finally {', '    if (heartbeatTimer) clearInterval(heartbeatTimer);',
  '  }', '}', '', exported, ''].join('\n');
const fabricated = ['await runClaimedVideoJob(job);', '}', '', exported, ''].join('\n');
const stop = `REPLACE REJECTED ${path}: this identical edit has already been blocked 2 times and repeating it cannot succeed. STRATEGY CHANGE REQUIRED: re-read the file.`;
const durable = [path, 'lib/video/job-queue.ts'].reduce((previous, sourcePath) =>
  rememberVerifiedRepairSource(previous, {path:sourcePath, sha, excerpt:'old durable text '.repeat(210)}), []);

function render(observations, sources = durable, system = 'Preserve scope. '.repeat(98)) {
  const task = 'Repair the verified video queue failure';
  const messages = [{role:'system',content:system}, {role:'user',
    content:JSON.stringify({task, observations:repairPlannerObservations(observations,sources)})}];
  const output = budgetRepairMessages(messages,8192,1536,'cpu');
  assert.equal(output[0],messages[0]);
  assert.equal(JSON.parse(output[1].content).task,task);
  return JSON.parse(output[1].content).observations;
}

test('attempt two retains the last rejection and actual contiguous corrective lines under the production CPU edit budget', () => {
  assert.equal(applyExactRepairEdit(source,fabricated,'new').reason,'SOURCE_BLOCK_NOT_FOUND');
  assert.equal(applyAnchoredRepairEdit(source,fabricated,'new').reason,'SOURCE_BLOCK_NOT_FOUND');
  const span = correctiveSourceSpan(source,fabricated);
  assert.ok(source.includes(span.text));
  const feedback = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND; inspect the file and choose a unique exact block. ACTUAL CURRENT TEXT of ${path} around line 840 (copy the old block from these exact bytes):\n${span.text}`;
  // Older deployed checkpoint format: two rejected proposals, then repeated stop decisions.
  const saved = JSON.parse(JSON.stringify([feedback,feedback,stop,stop]));
  const rendered = render(saved);
  assert.ok(rendered.includes(stop));
  assert.ok(rendered.includes(feedback));
  assert.equal(rendered.filter(entry => entry === feedback).length,1);
  assert.equal(rendered.filter(entry => entry === stop).length,1);
  assert.deepEqual(saved,[feedback,feedback,stop,stop]);
});

test('a later committed write or authenticated read of another blob retires old corrective text', () => {
  const obsolete = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); ACTUAL CURRENT TEXT of ${path}, lines 835-842:\nobsoleteDiagnostic();`;
  const replacementSha = 'd'.repeat(40);
  const fresh = rememberVerifiedRepairSource([], {path, sha:replacementSha, excerpt:'freshDiagnostic();'});
  for (const transition of [
    `UPDATED ${path}; commit ${replacementSha}`,
    `READ ${path} (sha ${replacementSha}):\nfreshDiagnostic();`,
  ]) {
    assert.doesNotMatch(render([obsolete,stop,transition],fresh).join('\n'),/obsoleteDiagnostic/);
  }
  assert.doesNotMatch(render([obsolete],fresh).join('\n'),/obsoleteDiagnostic/);
});

test('an oversize corrective window preserves one contiguous range of complete Unicode source lines', () => {
  const anchor = '  const current = inspectLease(); // 🛠';
  const padding = '  // ' + '🛠'.repeat(160);
  const lines = [padding,padding,padding,padding,anchor,padding,padding,padding,padding];
  const span = correctiveSourceSpan(lines.join('\n'), ['not present','still missing',anchor].join('\n'));
  assert.ok(span.text.length <= 1200);
  assert.ok(span.text.includes(anchor));
  assert.equal(span.text,lines.slice(span.fromLine - 1,span.toLine).join('\n'));
  assert.equal(span.text.isWellFormed(),true);
  assert.equal(correctiveSourceSpan(anchor+'\n'+anchor,anchor),null);
  const oversize = anchor.repeat(70);
  assert.equal(correctiveSourceSpan(oversize,oversize),null);
});

test('a diagnostic containing a quoted rejection is never promoted above authenticated source', () => {
  const diagnostic = 'WORKFLOW\n' + failedWorkflowLogExcerpt('Error: password=synthetic_fixture_only\n' + stop);
  assert.doesNotMatch(diagnostic,/synthetic_fixture_only/);
  const result = render([diagnostic]);
  assert.ok(result.some(entry => entry.startsWith('VERIFIED_SOURCE ')));
  assert.ok(!result.some(entry => entry.includes(diagnostic)));
});

test('shortening a rejected edit diagnostic never leaves half of a Unicode source character', () => {
  const prefix = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); lines 3-9:\n`;
  const correction = prefix + '🛠'.repeat(800);
  for (let offset = 0; offset < 8; offset++) {
    const result = render([correction],durable,'r'.repeat(1820 + offset));
    const partial = result.find(entry => entry.startsWith(prefix));
    assert.match(partial,/Partial diagnostic excerpt/);
    assert.equal(partial.isWellFormed(),true);
  }
});

test('a verified read of a second file after rejection receives first CPU prompt priority', () => {
  const other = 'lib/video/storyboard.ts';
  const otherSha = 'b'.repeat(40);
  const correction = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); ACTUAL CURRENT TEXT of ${path}, lines 3-5:\n${'old source line; '.repeat(55)}`;
  const read = `READ ${other} (sha ${otherSha}):\nexport function approveControlledStoryboard() { return true; }`;
  const sources = rememberVerifiedRepairSource(durable, {path:other,sha:otherSha,excerpt:read.split('\n')[1]});
  assert.equal(repairPlannerObservations([correction,read],sources).at(-1),read);
  assert.ok(render([correction,read],sources).includes(read));
  assert.equal(repairPlannerObservations([read,correction],sources).at(-1),correction);
});

test('a spanless rejection preserves the latest eligible corrective span of the unchanged blob', () => {
  const correction = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); ACTUAL CURRENT TEXT of ${path}, lines 3-5:\nactualUniqueSource();`;
  const bare = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); No bounded unique source anchor was found; re-read the file before editing.`;
  const result = render([correction,bare]);
  assert.ok(result.includes(correction));
  assert.ok(result.includes(bare));
  const newer = 'd'.repeat(40);
  const fresh = rememberVerifiedRepairSource([], {path,sha:newer,excerpt:'fresh source;'});
  assert.ok(!repairPlannerObservations([correction,bare.replace(sha,newer)],fresh).includes(correction));
});

test('oversized unique anchor falls through to a usable shorter complete line, never past ambiguity', () => {
  const long = 'x'.repeat(1300);
  const short = 'const value = getValue();';
  const lines = [long,short,'return value;'];
  const proposal = [long,short].join('\n');
  const span = correctiveSourceSpan(lines.join('\n'),proposal);
  assert.equal(span.anchorLine,2);
  assert.ok(span.text.length <= 1200);
  assert.equal(span.text,lines.slice(span.fromLine-1,span.toLine).join('\n'));
  assert.equal(correctiveSourceSpan([long,long,short].join('\n'),proposal),null);
});

test('a long promoted read reserves the full same-blob correction and latest rejection within the CPU window', () => {
  const other = 'lib/video/job-queue.ts';
  const otherSha = 'b'.repeat(40);
  const correction = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); ACTUAL CURRENT TEXT of ${path}, lines 3-5:\nactualUniqueSource();`;
  const bare = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); No bounded unique source anchor was found; re-read the file before editing.`;
  const prefix = `READ ${other} (sha ${otherSha}):\n`;
  const read = prefix + 'export function inspectQueue() {}\n' + '// 🛠 queue detail\n'.repeat(850);
  const sources = rememberVerifiedRepairSource(durable, {path:other,sha:otherSha,excerpt:read.slice(prefix.length)});
  const observations = [correction,bare,read];
  const result = render(observations,sources);
  assert.ok(result.includes(correction));
  assert.ok(result.includes(bare));
  assert.ok(result.at(-1).startsWith(prefix));
  assert.match(result.at(-1),/inspectQueue/);
  assert.match(result.at(-1),/Partial diagnostic excerpt/);
  assert.equal(result.at(-1).isWellFormed(),true);
  assert.deepEqual(observations,[correction,bare,read]);
});

test('untrusted workflow text quoting a rejection does not reserve CPU space ahead of an authenticated read', () => {
  const prefix = `READ lib/video/job-queue.ts (sha ${'b'.repeat(40)}):\n`;
  const read = prefix + '// queue detail\n'.repeat(900);
  const quoted = 'WORKFLOW\n' + stop;
  const result = render([quoted,read],[]);
  assert.ok(result.at(-1).startsWith(prefix));
  assert.match(result.at(-1),/Partial diagnostic excerpt/);
  assert.ok(!result.includes(quoted));
});

test('a quote-heavy prefix cannot displace the diagnostic line of a fitting reserved read', () => {
  const task = "Fix TS2304: Cannot find name 'retryClaim'";
  const prefix = `READ lib/video/job-queue.ts (sha ${'b'.repeat(40)}):\n`;
  const feedback = `REPLACE BLOCKED ${path}: SOURCE_BLOCK_NOT_FOUND (blob ${sha}); use the current source.`;
  const read = prefix + '"'.repeat(750) + '\n' + '// context\n'.repeat(60) +
    'await retryClaim(job);\n' + '// trailing details\n'.repeat(150);
  const system = {role:'system', content:'s'.repeat(2480)};
  const observations = repairPlannerObservations([feedback,read],[]);
  const output = budgetRepairMessages([system, {role:'user', content:JSON.stringify({task, observations})}],
    8192,1536,'cpu');
  const result = JSON.parse(output[1].content).observations;
  assert.equal(result[0],feedback);
  assert.ok(result[1].startsWith(prefix));
  assert.match(result[1],/await retryClaim\(job\);/);
  assert.match(result[1],/Partial diagnostic excerpt/);
  assert.ok(output[0].content.length + output[1].content.length <= (3072 - 1536 - 512 - 2 * 12) * 3);
});
