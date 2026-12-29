import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyParisGoalIntake, PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE } from './code-repair-policy.mjs';

// The exact goal shape the Dec 26 live audit admitted 23 times (course
// names and counts vary; the sentence structure is the family's).
const auditGoal = (course, lessons, approved, published) =>
  `Reconcile the published course "${course}" (1cdf101e-b0b8-4393-8fe4-20e8217f97a4) against the current canonical Course Builder and learner visibility contract. The Dec 26 live audit found ${lessons} canonical lessons, ${approved} with approved=true, ${published} with is_published=true, 0 satisfying the shell detector visibility rule.`;

test('the Dec 26 audit family is classified as database-state reconciliation, never a code repair', () => {
  assert.equal(classifyParisGoalIntake(auditGoal('Culinary Training Pathway', 10, 0, 0)), 'data-reconciliation');
  assert.equal(classifyParisGoalIntake(auditGoal('Prestige Barber Course', 14, 0, 14)), 'data-reconciliation');
  assert.equal(classifyParisGoalIntake(auditGoal('HVAC Technician', 58, 0, 58)), 'data-reconciliation');
  assert.equal(classifyParisGoalIntake(auditGoal('Commercial Driver License Training (Class A & B) — ELDT', 53, 0, 53)), 'data-reconciliation');
  assert.equal(PARIS_INTAKE_DATA_RECONCILIATION_ERROR_CODE, 'PARIS_INTAKE_DATA_RECONCILIATION');
});

test('partial resemblances stay code repairs — the guard demands the full conjunction', () => {
  // Same opening, but the defect is in the contract's code, with no
  // database census cited.
  assert.equal(classifyParisGoalIntake('Reconcile the published course loader against the current canonical Course Builder and learner visibility contract: the check in lib/course/visibility.ts misreads the published flag and hides live lessons.'), 'code-repair');
  // Census language without the reconciliation framing.
  assert.equal(classifyParisGoalIntake('Fix the admin course list: it renders canonical lessons, 10 with approved=true, 2 with is_published=false, under the wrong heading.'), 'code-repair');
  // An ordinary code defect.
  assert.equal(classifyParisGoalIntake('Fix the narration quality gate so a lesson whose narration repeats a sentence fails validation before publication.'), 'code-repair');
  assert.equal(classifyParisGoalIntake(''), 'code-repair');
  assert.equal(classifyParisGoalIntake(null), 'code-repair');
});
