import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(
  new URL(
    '../../supabase/migrations/20261214130000_learner_enrollment_identity_or_predicates.sql',
    import.meta.url,
  ),
  'utf8',
);

// The defect: database-side learner-access predicates on program_enrollments
// used COALESCE(user_id, student_id) = auth.uid(), which treats a non-null
// user_id as authoritative. Application-side resolvers (resolve-course-
// enrollment, getUserEnrollments, the orientation server action) all use OR
// semantics. A learner whose enrollment row carries a stale/foreign user_id
// alongside their real student_id was invisible to session reads and
// rejected by the workbook write gate while admin reads showed them active.

test('the migration contains no COALESCE identity predicate on program_enrollments', () => {
  // Executable SQL only — the header comment documents the old predicate.
  const executable = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  assert.doesNotMatch(executable, /coalesce\(\s*e?\.?user_id\s*,\s*e?\.?student_id\s*\)/i);
});

test('the learner SELECT policy uses the OR identity predicate', () => {
  assert.match(sql, /DROP POLICY IF EXISTS program_enrollments_owner_read ON public\.program_enrollments/);
  assert.match(
    sql,
    /CREATE POLICY program_enrollments_owner_read[\s\S]*?USING \(\(SELECT auth\.uid\(\)\) = user_id OR \(SELECT auth\.uid\(\)\) = student_id\)/,
  );
  // The legacy single-key February policy is dropped so the policy union
  // cannot keep a user_id-only learner read beside the canonical policy.
  assert.match(sql, /DROP POLICY IF EXISTS "Users can view own program enrollments" ON public\.program_enrollments/);
});

test('workbook_program_access uses OR in the enrollment branch and keeps the other branches', () => {
  assert.match(sql, /CREATE OR REPLACE FUNCTION rpc_private\.workbook_program_access\(p_program uuid\)/);
  assert.match(
    sql,
    /WHERE \(e\.user_id=\(SELECT auth\.uid\(\)\) OR e\.student_id=\(SELECT auth\.uid\(\)\)\) AND e\.program_id=p_program/,
  );
  // Enrollment branch still requires an unrevoked, live-status enrollment.
  assert.match(sql, /e\.revoked_at IS NULL AND e\.status IN \('active','enrolled','in_progress','confirmed','completed'\)\)/);
  // Instructor-assignment and program-holder branches are preserved verbatim.
  assert.match(sql, /FROM public\.instructor_assignments a JOIN public\.courses c ON c\.id=a\.course_id/);
  assert.match(sql, /rpc_private\.holder_program_workbook_read\(p_program\)/);
});

test('can_edit_digital_workbook uses OR in the enrollment branch and keeps the purchase branch', () => {
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.can_edit_digital_workbook\(p_workbook_id uuid\)/);
  assert.match(
    sql,
    /WHERE \(e\.user_id = \(SELECT auth\.uid\(\)\) OR e\.student_id = \(SELECT auth\.uid\(\)\)\)/,
  );
  assert.match(sql, /OR rpc_private\.workbook_purchase_access\(w\.id\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.can_edit_digital_workbook\(uuid\) TO authenticated, service_role/);
});

// Predicate-shape simulation over program_enrollments identity shapes.
// oldPredicate is the pre-fix COALESCE semantics; newPredicate is the OR
// semantics this migration installs (and the application already used).
const oldPredicate = (row, uid) => (row.user_id ?? row.student_id) === uid;
const newPredicate = (row, uid) => row.user_id === uid || row.student_id === uid;

const LEARNER = 'learner-id';
const OTHER = 'other-id';
const THIRD = 'third-id';

const shapes = [
  // [label, row, oldExpected, newExpected]
  ['both keys are the learner', { user_id: LEARNER, student_id: LEARNER }, true, true],
  ['user_id null, student_id is the learner', { user_id: null, student_id: LEARNER }, true, true],
  ['user_id is the learner, student_id null', { user_id: LEARNER, student_id: null }, true, true],
  // Kimberly shape: an ACTIVE program enrollment whose user_id carries a
  // different id while student_id is the learner. Pre-fix: invisible to
  // session reads and rejected by the workbook gate. Post-fix: visible.
  ['stale user_id, student_id is the learner', { user_id: OTHER, student_id: LEARNER }, false, true],
  // No cross-learner leak: a row belonging to two other people never matches.
  ['row belongs to other people entirely', { user_id: OTHER, student_id: THIRD }, false, false],
  ['empty row matches nobody', { user_id: null, student_id: null }, false, false],
];

for (const [label, row, oldExpected, newExpected] of shapes) {
  test(`identity predicate shape: ${label}`, () => {
    assert.equal(oldPredicate(row, LEARNER), oldExpected, 'pre-fix COALESCE semantics');
    assert.equal(newPredicate(row, LEARNER), newExpected, 'post-fix OR semantics');
  });
}
