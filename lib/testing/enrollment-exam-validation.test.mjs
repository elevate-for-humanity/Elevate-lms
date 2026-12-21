import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalCertiportCode, certiportCodesForProgram, isEnrolledCertiportExam } from '../partners/certiport-exam-policy.ts';
import { validateCertiportSelection, validateCredentialSelection } from './enrollment-exam-validation.ts';
import { loadCertiportExamEligibility, loadCredentialExamEligibility } from './enrollment-exam-loader.ts';

const enrolled = Object.freeze({ id: 'enrollment-a', user_id: 'student-a', student_id: null,
  program_id: 'program-a', program_slug: 'bookkeeping', course_id: 'course-a', status: 'active' });
const choose = (code, codes = ['ICBP'], enrollment = enrolled) =>
  validateCertiportSelection(enrollment, 'student-a', 'enrollment-a', code, codes);

function dbFixture(results) {
  const calls = [];
  results = { courses: { data: { id: 'course-a', program_id: 'program-a', status: 'published', metadata: {} } }, ...results };
  return { calls, from(table) {
    calls.push(['from', table]);
    const query = {
      select(value) { calls.push(['select', value]); return query; },
      eq(key, value) { calls.push(['eq', key, value]); return query; },
      or(value) { calls.push(['or', value]); return query; },
      not(...args) { calls.push(['not', ...args]); return query; },
      maybeSingle() { return Promise.resolve(results[table] ?? { data: null }); },
      then(resolve, reject) { return Promise.resolve(results[table] ?? { data: null }).then(resolve, reject); },
    };
    return query;
  }};
}

test('bookkeeping uses canonical ICBP and QBOCU; returned arrays cannot mutate registry', () => {
  assert.deepEqual(certiportCodesForProgram('bookkeeping'), ['ICBP', 'QBOCU']);
  certiportCodesForProgram('bookkeeping').push('ESB');
  assert.deepEqual(certiportCodesForProgram('bookkeeping'), ['ICBP', 'QBOCU']);
  assert.equal(canonicalCertiportCode('QB-ONLINE'), 'QBOCU');
  assert.equal(canonicalCertiportCode('ESB-V2-US'), 'ESB-V2-US');
});
for (const code of ['ESB', 'QB-DESKTOP', 'MOS-EXCEL-ASSOC', 'unknown', '__proto__', 'constructor']) {
  test(`bookkeeping rejects incompatible selection ${code}`, () => assert.equal(choose(code, [code]).ok, false));
}
test('prototype names never resolve to programs or aliases', () => {
  for (const value of ['__proto__', 'constructor', 'toString']) {
    assert.deepEqual(certiportCodesForProgram(value), []);
    assert.equal(canonicalCertiportCode(value), value);
  }
});
test('ICBP prep alone does not authorize QBOCU despite shared program and voucher family', () => {
  assert.equal(choose('ICBP').ok, true);
  assert.equal(choose('QBOCU').ok, false);
  assert.equal(choose('QB-ONLINE').ok, false);
});
test('legacy course code resolves without changing the original records', () => {
  const codes = Object.freeze(['QB-ONLINE']);
  assert.equal(choose('QBOCU', codes).ok, true);
  assert.equal(choose('QB-ONLINE', ['QBOCU']).ok, true);
  assert.deepEqual(codes, ['QB-ONLINE']);
});
for (const status of ['paused', 'withdrawn', 'cancelled', 'pending', null]) {
  test(`rejects enrollment status ${status}`, () => assert.equal(choose('ICBP', ['ICBP'], { ...enrolled, status }).ok, false));
}
test('completed students retain exam eligibility without resetting any progress', () => {
  assert.equal(choose('ICBP', ['ICBP'], { ...enrolled, status: 'completed' }).ok, true);
});
test('rejects missing, wrong and conflicting enrollment identities', () => {
  for (const row of [null, { ...enrolled, id: 'other' }, { ...enrolled, user_id: 'other' },
    { ...enrolled, student_id: 'other' }, { ...enrolled, course_id: null }, { ...enrolled, program_id: null }]) {
    assert.equal(choose('ICBP', ['ICBP'], row).ok, false);
  }
  assert.equal(choose('ICBP', ['ICBP'], { ...enrolled, user_id: null, student_id: 'student-a' }).ok, true);
});
test('unmapped programs and missing course evidence fail closed', () => {
  assert.equal(choose('ICBP', []).ok, false);
  assert.equal(choose('ICBP', ['ICBP'], { ...enrolled, program_slug: 'unreviewed' }).ok, false);
  assert.equal(isEnrolledCertiportExam('entrepreneurship', ['ESB-V2-US'], 'ESB'), false);
  assert.equal(isEnrolledCertiportExam('entrepreneurship', ['ESB-V2-US'], 'ESB-V2-US'), true);
});
test('provider-independent authorization requires exact program AND course credential IDs', () => {
  const input = { enrollment: enrolled, studentId: 'student-a', enrollmentId: 'enrollment-a',
    programId: 'program-a', credentialId: 'credential-a',
    programCredentialIds: ['credential-a'], courseCredentialIds: ['credential-a'] };
  assert.equal(validateCredentialSelection(input).ok, true);
  for (const patch of [{ programId: 'other' }, { credentialId: 'other' },
    { programCredentialIds: [] }, { courseCredentialIds: [] }]) {
    assert.equal(validateCredentialSelection({ ...input, ...patch }).ok, false);
  }
});
test('loader reads only the selected enrollment and published lessons of its course', async () => {
  const db = dbFixture({ program_enrollments: { data: enrolled }, lms_lessons: { data: [{ partner_exam_code: 'ICBP' }] } });
  assert.equal((await loadCertiportExamEligibility(db, 'student-a', 'enrollment-a', 'ICBP')).ok, true);
  assert.ok(db.calls.some(call => call[0] === 'eq' && call[1] === 'id' && call[2] === 'enrollment-a'));
  assert.ok(db.calls.some(call => call[0] === 'eq' && call[1] === 'course_id' && call[2] === 'course-a'));
  assert.ok(db.calls.some(call => call[0] === 'eq' && call[1] === 'is_published' && call[2] === true));
});
test('lookup failures never degrade to newest enrollment, self-pay or a catalog-only approval', async () => {
  for (const results of [
    { program_enrollments: { error: { code: '42703' } } },
    { program_enrollments: { data: enrolled }, lms_lessons: { error: { code: '42P01' } } },
    { program_enrollments: { data: enrolled }, lms_lessons: { data: {} } },
    { program_enrollments: { data: enrolled }, lms_lessons: { data: [] } },
  ]) {
    assert.equal((await loadCertiportExamEligibility(dbFixture(results), 'student-a', 'enrollment-a', 'ICBP')).ok, false);
  }
});
test('other owner is rejected before reading their course', async () => {
  const db = dbFixture({ program_enrollments: { data: { ...enrolled, user_id: 'other' } } });
  assert.equal((await loadCertiportExamEligibility(db, 'student-a', 'enrollment-a', 'ICBP')).ok, false);
  assert.equal(db.calls.filter(call => call[0] === 'from').length, 1);
});
test('schedule loader rejects legacy authorizations lacking explicit enrollment binding', async () => {
  const db = dbFixture({});
  assert.equal((await loadCredentialExamEligibility(db, { user_id: 'student-a', program_id: 'program-a', credential_id: 'credential-a', enrollment_id: null })).ok, false);
  assert.equal(db.calls.length, 0);
});
test('schedule loader checks exact program and course registry IDs', async () => {
  const auth = { user_id: 'student-a', enrollment_id: 'enrollment-a', program_id: 'program-a', credential_id: 'credential-a' };
  const results = { program_enrollments: { data: enrolled }, program_credentials: { data: [{ credential_id: 'credential-a' }] }, training_courses: { data: [{ credential_id: 'credential-a' }] } };
  assert.equal((await loadCredentialExamEligibility(dbFixture(results), auth)).ok, true);
  assert.equal((await loadCredentialExamEligibility(dbFixture({ ...results, training_courses: { data: null } }), auth)).ok, false);
  assert.equal((await loadCredentialExamEligibility(dbFixture({ ...results, program_credentials: { error: { code: '42P01' } } }), auth)).ok, false);
});

test('reviewed current ICBP course authorizes ICBP only without editing lessons or progress', async () => {
  const courseId = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';
  const programId = 'bd503ebf-d8e1-4c79-9efe-a72c001589b4';
  const course = { id: courseId, program_id: programId, status: 'published', metadata: { sourceVersion: 'icbp-elevate-rebuild-2026-10-31-v1' } };
  const results = { program_enrollments: { data: { ...enrolled, course_id: courseId, program_id: programId } },
    lms_lessons: { data: [] }, courses: { data: course } };
  assert.equal((await loadCertiportExamEligibility(dbFixture(results), 'student-a', 'enrollment-a', 'ICBP')).ok, true);
  assert.equal((await loadCertiportExamEligibility(dbFixture(results), 'student-a', 'enrollment-a', 'QBOCU')).ok, false);
  for (const patch of [{ id: 'another-course' }, { program_id: 'other' }, { status: 'draft' },
    { metadata: { sourceVersion: 'new-unreviewed' } }, { metadata: { ...course.metadata, ownerWithdrawal: {} } }]) {
    assert.equal((await loadCertiportExamEligibility(dbFixture({ ...results, courses: { data: { ...course, ...patch } } }), 'student-a', 'enrollment-a', 'ICBP')).ok, false);
  }
});

test('coded lessons cannot authorize withdrawn, foreign-program or unpublished courses', async () => {
  const results = { program_enrollments: { data: enrolled }, lms_lessons: { data: [{ partner_exam_code: 'ICBP' }] } };
  for (const course of [null, { id: 'course-a', program_id: 'other', status: 'published' },
    { id: 'course-a', program_id: 'program-a', status: 'draft' },
    { id: 'course-a', program_id: 'program-a', status: 'published', metadata: { ownerWithdrawal: {} } }]) {
    assert.equal((await loadCertiportExamEligibility(dbFixture({ ...results, courses: { data: course } }), 'student-a', 'enrollment-a', 'ICBP')).ok, false);
  }
});
