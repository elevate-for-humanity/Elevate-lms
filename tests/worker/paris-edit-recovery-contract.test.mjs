import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Contract: the repair controller actually wires the edit recovery —
// the anchored fallback runs on SOURCE_BLOCK_NOT_FOUND, the repeated-
// edit budget gates the replace action, and the blocked-edit history
// survives checkpoints (continuations) alongside inspectionHistory.
const engineer = readFileSync(
  new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');

test('controller imports the edit-recovery helpers', () => {
  assert.match(engineer, /from '.\/paris-edit-recovery\.mjs'/);
  assert.match(engineer, /applyAnchoredRepairEdit/);
  assert.match(engineer, /checkReplaceBudget/);
  assert.match(engineer, /clearReplaceHistoryForPath/);
});

test('anchored fallback is attempted only after an exact SOURCE_BLOCK_NOT_FOUND', () => {
  const fallbackAt = engineer.indexOf('applyAnchoredRepairEdit(current.content');
  assert.ok(fallbackAt > 0);
  const guardAt = engineer.lastIndexOf("edit.reason === 'SOURCE_BLOCK_NOT_FOUND'", fallbackAt);
  assert.ok(guardAt > 0 && guardAt < fallbackAt);
});

test('repeated identical blocked edits are rejected with a strategy-change directive', () => {
  assert.match(engineer, /REPLACE REJECTED /);
  assert.match(engineer, /STRATEGY CHANGE REQUIRED/);
  assert.match(engineer, /blockedEditsAlreadyAttempted/);
});

test('blocked-edit history is checkpointed and restored', () => {
  assert.match(engineer, /editHistory\?: string\[\]/);
  assert.match(engineer, /editHistory:editHistory\.slice\(-30\)/);
  assert.match(engineer, /saved\?\.editHistory/);
});

test('invalid edit operands cannot consume the source-anchor repetition budget', () => {
  const invalid = engineer.indexOf("if (edit.reason === 'INVALID_EXACT_EDIT')");
  const remember = engineer.indexOf('if (budget.key) editHistory.push(budget.key);');
  assert.ok(invalid >= 0 && invalid < remember);
  assert.match(engineer.slice(invalid, remember), /provide valid literal source and replacement text/);
  assert.match(engineer.slice(invalid, remember), /continue;\s*\}/);
});
