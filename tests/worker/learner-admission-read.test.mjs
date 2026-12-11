import test from 'node:test';
import assert from 'node:assert/strict';
import { hasApprovedPaidLearnerEnrollment } from '../../lib/learner/approved-paid-admission.mjs';
const userId = 'qa-learner';
const paid = { user_id: userId, status: 'active', access_status: 'active',
  access_granted_at: '2026-12-10', payment_status: 'paid',
  approved_at: '2026-12-10', approved_by: 'qa-admin' };
const directPaid = { id: 'qa', student_id: userId, status: 'active', revoked_at: null };
const ok = data => ({ data, error: null, status: 200 });
const bad = (status, code = 'PGRST001') => ({ data: null, status,
  error: { code, message: 'synthetic-private-message' } });
function dbWith(program, direct = []) {
  const responses = { program_enrollments: [...program], course_enrollments: [...direct] };
  const calls = [];
  return { calls, from(table) {
    calls.push(table);
    const builder = { select() { return this; }, or() { return this; },
      eq() { return this; }, is() { return this; }, in() { return this; },
      async limit() {
        if (!responses[table]?.length) throw Error('unexpected read');
        const value = responses[table].shift();
        if (value instanceof Error) throw value;
        return value;
      },
    };
    return builder;
  } };
}
const cases = [
  ['approved program has one authoritative read', [ok([paid])], [], true, ['program_enrollments']],
  ['transient program read recovers without fallback', [bad(503),ok([paid])], [], true, ['program_enrollments','program_enrollments']],
  ['transient gateway failures are bounded', [bad(502),bad(504)], [], 'error', ['program_enrollments','program_enrollments']],
  ['status-zero transport abort recovers on authoritative program read', [bad(0,''),ok([paid])], [], true, ['program_enrollments','program_enrollments']],
  ['status-zero transport failure is bounded without fallback', [bad(0,''),bad(0,null)], [ok([directPaid])], 'error', ['program_enrollments','program_enrollments']],
  ['status-zero error with database code is not retried', [bad(0,'42501')], [ok([directPaid])], 'error', ['program_enrollments']],
  ['direct transport recovery retries only direct query', [ok([])], [bad(0,''),ok([directPaid])], true, ['program_enrollments','course_enrollments','course_enrollments']],
  ['authorization denied is not retried', [bad(403,'42501')], [], 'error', ['program_enrollments']],
  ['schema error is not retried', [bad(400,'42703')], [], 'error', ['program_enrollments']],
  ['malformed program response cannot enable direct fallback', [ok(null)], [ok([directPaid])], 'error', ['program_enrollments']],
  ['program request exception cannot enable fallback', [Error('synthetic-private-exception')], [ok([directPaid])], 'error', ['program_enrollments']],
  ['unpaid program prevents course fallback', [ok([{...paid,payment_status:'unpaid'}])], [ok([directPaid])], false, ['program_enrollments']],
  ['direct course access after successful empty program read', [ok([])], [ok([directPaid])], true, ['program_enrollments','course_enrollments']],
  ['transient direct read retries only direct query', [ok([])], [bad(504),ok([directPaid])], true, ['program_enrollments','course_enrollments','course_enrollments']],
  ['direct authorization failure does not admit', [ok([])], [bad(401)], 'error', ['program_enrollments','course_enrollments']],
  ['malformed direct response does not admit', [ok([])], [ok(null)], 'error', ['program_enrollments','course_enrollments']],
  ['malformed program row cannot enable fallback', [ok([null])], [ok([directPaid])], 'error', ['program_enrollments']],
  ['malformed direct row cannot admit', [ok([])], [ok([null])], 'error', ['program_enrollments','course_enrollments']],
  ['wrong direct subject cannot admit', [ok([])], [ok([{...directPaid,student_id:'other-learner'}])], false, ['program_enrollments','course_enrollments']],
  ['revoked direct row cannot admit even if returned by database', [ok([])], [ok([{...directPaid,revoked_at:'2026-12-10'}])], false, ['program_enrollments','course_enrollments']],
  ['inactive direct row cannot admit even if returned by database', [ok([])], [ok([{...directPaid,status:'pending'}])], false, ['program_enrollments','course_enrollments']],
  ['direct projection missing identity cannot admit', [ok([])], [ok([{id:'qa',status:'active',revoked_at:null}])], false, ['program_enrollments','course_enrollments']],
  ['direct projection missing revocation cannot admit', [ok([])], [ok([{id:'qa',student_id:userId,status:'active'}])], false, ['program_enrollments','course_enrollments']],
  ['completed direct course retains access', [ok([])], [ok([{...directPaid,status:'completed'}])], true, ['program_enrollments','course_enrollments']],
  ['no enrollment remains denied', [ok([])], [ok([])], false, ['program_enrollments','course_enrollments']],
  ['revoked paid program cannot fall back', [ok([{...paid,revoked_at:'2026-12-10'}])], [ok([directPaid])], false, ['program_enrollments']],
];

for (const [name,program,direct,expected,calls] of cases) {
  test(name, async () => {
    const db=dbWith(program,direct);
    if(expected==='error') await assert.rejects(hasApprovedPaidLearnerEnrollment(db,userId), /^Error: LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE$/);
    else assert.equal(await hasApprovedPaidLearnerEnrollment(db,userId),expected);
    assert.deepEqual(db.calls,calls);
  });
}
test('diagnostics retain relation and allowlisted error code without raw details', async t => {
  const logs=[];
  t.mock.method(console,'error',value=>logs.push(value));
  await assert.rejects(hasApprovedPaidLearnerEnrollment(dbWith([bad(400,'42703')]),userId),/LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE/);
  assert.equal(logs.length,1);
  assert.deepEqual(JSON.parse(logs[0]),{event:'LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE',relation:'program_enrollments',kind:'database_error',status:400,code:'42703'});
  assert.ok(!logs[0].includes('synthetic-private-message'));
});
