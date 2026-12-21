import { verifyRetiredAuth } from '../../scripts/qa/verify-retired-auth.mjs';
// @vitest-environment node
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  parseLearnerHolderReceipt,
  verifyLearnerHolderReceipt,
} from '../../scripts/qa/qa-learner-holder-cleanup-receipt.mjs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('scripts/qa/provision-learner-program-holder-e2e.mjs', 'utf8');
const fixtureScript = ts.createSourceFile('provision.mjs', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);

function fixtureFunction(name: string) {
  const declaration = fixtureScript.statements.find(
    (statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name,
  );
  if (!declaration) throw new Error('Missing fixture function: ' + name);
  return declaration.getText(fixtureScript);
}

const cleanup = fixtureFunction('cleanup');
const mustHelper = fixtureFunction('must');
const defaultRunId = '12345-2-4';
const courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
type Row = Record<string, any>;
const id = (name: string) => {
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(name)) return name;
  const hex = createHash('sha256').update(name).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};
const idFields = new Set([
  'id',
  'user_id',
  'student_id',
  'program_id',
  'course_id',
  'program_holder_id',
  'primary_program_id',
  'enrollment_id',
  'qaProgramId',
  'holderId',
  'holderProgramId',
  'hvacEnrollmentId',
  'holderEnrollmentId',
  'apprenticeEnrollmentId',
  'enrollmentId',
]);
function normalizeIds(value: any): void {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (idFields.has(key) && typeof child === 'string') value[key] = id(child);
    else normalizeIds(child);
  }
}

function harness(runId = defaultRunId, isProductionDisposable = false) {
  const marker = 'qa-portal-e2e-' + runId;
  const state: Row = {
    runId,
    marker,
    qaProgramId: 'program',
    holderId: 'holder',
    holderProgramId: 'link',
    hvacEnrollmentId: 'hvac',
    holderEnrollmentId: 'holder-enrollment',
  };
  const users: Row[] = [];
  const profiles: Row[] = [];
  for (const [key, kind, role] of [
    ['learner', 'learner', 'student'],
    ['programHolder', 'program-holder', 'program_holder'],
    ['holderStudent', 'holder-student', 'student'],
  ]) {
    const email = `${marker}-${kind}@qa.invalid`;
    state[key] = { id: key, email };
    users.push({ id: key, email, app_metadata: { qa_e2e: true, qa_run_id: runId, role } });
    profiles.push({
      id: key,
      email: key === 'holderStudent' ? `${marker}-${kind}@roster.qa.invalid` : email,
      role,
      program_holder_id: key === 'programHolder' ? 'holder' : null,
    });
  }
  const tables: Record<string, Row[]> = {
    programs: [{ id: 'program', slug: `${marker}-program`, category: 'qa' }],
    program_holders: [
      {
        id: 'holder',
        user_id: 'programHolder',
        primary_program_id: 'program',
        features: { qa_e2e: true, qa_run_id: runId },
      },
    ],
    program_holder_programs: [{ id: 'link', program_holder_id: 'holder', program_id: 'program' }],
    program_enrollments: [
      {
        id: 'hvac',
        user_id: 'learner',
        student_id: 'learner',
        course_id: courseId,
        source: 'qa-e2e',
      },
      {
        id: 'holder-enrollment',
        user_id: 'holderStudent',
        student_id: 'holderStudent',
        program_id: 'program',
        program_holder_id: 'holder',
        source: 'qa-e2e',
      },
    ],
    profiles,
    program_holder_reports: [
      {
        id: 'report',
        program_holder_id: 'holder',
        user_id: 'programHolder',
        report_type: 'student_progress',
        metadata: { enrollment_id: 'holder-enrollment' },
      },
      {
        id: 'other-report',
        program_holder_id: 'other-holder',
        user_id: 'other-user',
        report_type: 'student_progress',
        metadata: { enrollment_id: 'other-enrollment' },
      },
    ],
    course_enrollments: [
      { id: 'course-enrollment', student_id: 'learner' },
      { id: 'other-course-enrollment', student_id: 'other-user' },
    ],
  };
  normalizeIds(state);
  normalizeIds(tables);
  normalizeIds(users);
  const errors: Record<string, string> = {};
  const writes: string[] = [];
  const keepRows = new Set<string>();
  let authError: Row | null = null;
  const db = {
    from(table: string) {
      tables[table] ??= [];
      const predicates: ((row: Row) => boolean)[] = [];
      let mode = '',
        one = false,
        patch: Row = {};
      const query: any = {
        select: () => {
          mode ||= 'select';
          return query;
        },
        delete: () => {
          mode = 'delete';
          return query;
        },
        update: (value: Row) => {
          mode = 'update';
          patch = value;
          return query;
        },
        eq: (column: string, value: unknown) => {
          if (!mode) throw new Error('PostgREST requires select/update/delete before filters');
          if (column === 'answers' && typeof value === 'string') {
            const jsonb = JSON.parse(value);
            predicates.push((row) => isDeepStrictEqual(row[column], jsonb));
          } else {
            predicates.push((row) => row[column] === value);
          }
          return query;
        },
        is: (column: string, value: null) => {
          predicates.push((row) => row[column] === value);
          return query;
        },
        contains: (column: string, value: Row) => {
          predicates.push((row) =>
            Object.entries(value).every(([key, expected]) => row[column]?.[key] === expected),
          );
          return query;
        },
        like: (column: string, pattern: string) => {
          if (!mode) throw new Error('PostgREST requires select/update/delete before filters');
          const regex = new RegExp(
            `^${pattern
              .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
              .replace(/%/g, '.*')
              .replace(/_/g, '.')}$`,
          );
          predicates.push((row) => typeof row[column] === 'string' && regex.test(row[column]));
          return query;
        },
        limit: () => query,
        maybeSingle: () => {
          one = true;
          return query;
        },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          const rows = tables[table].filter((row) => predicates.every((matches) => matches(row)));
          const message = errors[`${mode}:${table}`];
          if (mode !== 'select') writes.push(`${mode}:${table}`);
          if (message)
            return Promise.resolve({ data: null, error: { message } }).then(resolve, reject);
          if (mode === 'delete' && !keepRows.has(table))
            tables[table] = tables[table].filter((row) => !rows.includes(row));
          if (mode === 'update') for (const row of rows) Object.assign(row, patch);
          return Promise.resolve({ data: one ? (rows[0] ?? null) : rows, error: null }).then(
            resolve,
            reject,
          );
        },
      };
      return query;
    },
    auth: {
      admin: {
        listUsers: vi.fn(async () => ({ data: { users, nextPage: null }, error: null })),
        getUserById: vi.fn(async (id: string) => {
          if (authError) return { data: null, error: authError };
          const user = users.find((user) => user.id === id);
          return user
            ? { data: { user }, error: null }
            : { data: { user: null }, error: { status: 404, code: 'user_not_found' } };
        }),
        deleteUser: vi.fn(async (id: string, softDelete: boolean) => {
          expect(softDelete).toBe(true);
          writes.push('auth:delete');
          if (errors['auth:delete'])
            return { error: { status: 500, message: errors['auth:delete'] } };
          const user = users.find((user) => user.id === id);
          if (!user)
            return { error: { status: 404, code: 'user_not_found', message: 'User not found' } };
          // GoTrue may redact soft-deleted identity metadata. Replay must not
          // mistake that for a live account with forged QA authority.
          Object.assign(user, {
            deleted_at: '2026-11-24T00:00:00Z',
            email: null,
            app_metadata: {},
          });
          return { error: null };
        }),
      },
    },
  };
  const run = () =>
    runInNewContext(`(async () => { ${mustHelper}\n${cleanup}\n await cleanup(); })()`, {
      db,
      verifyRetiredAuth,
      parseLearnerHolderReceipt,
      verifyLearnerHolderReceipt,
      statePath: 'private-state',
      QA_HVAC_COURSE_ID: courseId,
      isProductionDisposable,
      marker,
      runId,
      readFile: async () => JSON.stringify(state),
      console: { log: vi.fn() },
    }) as Promise<void>;
  return {
    run,
    state,
    tables,
    users,
    writes,
    errors,
    keepRows,
    db,
    setAuthError: (error: Row) => {
      authError = error;
    },
  };
}

function addExtraFixtures(f: ReturnType<typeof harness>) {
  const { runId, marker } = f.state;
  f.state.holderRoster = [];
  for (const [kind, role] of [
    ['apprentice', 'apprentice'],
    ['holder-active-student', 'student'],
    ['holder-completed-student', 'student'],
  ]) {
    const email = `${marker}-${kind}@qa.invalid`;
    const enrollmentId = id(`${kind}-enrollment`);
    if (kind === 'apprentice') {
      f.state.apprentice = { id: id(kind), email };
      f.state.apprenticeEnrollmentId = enrollmentId;
    } else {
      // Exact-run cleanup requires complete identity receipts.
      f.state.holderRoster.push({ id: id(kind), kind, email, enrollmentId });
    }
    f.users.push({ id: id(kind), email, app_metadata: { qa_e2e: true, qa_run_id: runId, role } });
    f.tables.profiles.push({ id: id(kind), email, role });
    f.tables.program_enrollments.push({
      id: enrollmentId,
      user_id: id(kind),
      student_id: id(kind),
      email,
      source: 'qa-e2e',
      program_slug: kind === 'apprentice' ? 'barber-apprenticeship' : `${marker}-program`,
      program_id: id(kind === 'apprentice' ? 'barber' : 'program'),
      program_holder_id: kind === 'apprentice' ? null : id('holder'),
    });
    f.tables.course_enrollments.push({ id: `${kind}-course`, student_id: id(kind) });
  }
}
describe('run-owned Program Holder fixture cleanup', () => {
  it('cleans all six fixture identities and replays without further writes', async () => {
    const f = harness();
    addExtraFixtures(f);
    await f.run();
    expect(f.users).toHaveLength(6);
    expect(f.users.every((user) => user.deleted_at)).toBe(true);
    expect(f.tables.profiles).toEqual([]);
    expect(f.tables.program_enrollments).toEqual([]);
    expect(f.tables.course_enrollments.map((row) => row.id)).toEqual([
      id('other-course-enrollment'),
    ]);
    const before = f.writes.length;
    await f.run();
    expect(f.writes).toHaveLength(before);
  });

  it.each([
    'apprentice-auth',
    'roster-auth',
    'apprentice-enrollment',
    'roster-enrollment',
    'duplicate-id',
  ])('rejects %s before any writes', async (kind) => {
    const f = harness();
    addExtraFixtures(f);
    if (kind === 'apprentice-auth')
      f.users.find((user) => user.id === id('apprentice'))!.app_metadata.qa_run_id = 'other-run';
    if (kind === 'roster-auth')
      f.users.find((user) => user.id === id('holder-active-student'))!.app_metadata.qa_e2e = false;
    if (kind === 'apprentice-enrollment')
      f.tables.program_enrollments.find((row) => row.id === id('apprentice-enrollment'))!.source =
        'real';
    if (kind === 'roster-enrollment')
      f.tables.program_enrollments.find(
        (row) => row.id === id('holder-active-student-enrollment'),
      )!.program_holder_id = 'other-holder';
    if (kind === 'duplicate-id') f.state.holderRoster[1].id = id('holder-active-student');
    await expect(f.run()).rejects.toThrow(
      /(?:rejected mismatched|invalid or duplicate fixture receipt|mismatched Auth identity)/,
    );
    expect(f.writes).toEqual([]);
  });

  it('cleans a partially provisioned roster identity without an enrollment', async () => {
    const f = harness();
    addExtraFixtures(f);
    f.state.holderRoster[1].enrollmentId = null;
    f.tables.program_enrollments = f.tables.program_enrollments.filter(
      (row) => row.id !== id('holder-completed-student-enrollment'),
    );
    await f.run();
    expect(f.users.every((user) => user.deleted_at)).toBe(true);
    expect(f.tables.profiles).toEqual([]);
    expect(f.tables.course_enrollments.map((row) => row.id)).toEqual([
      id('other-course-enrollment'),
    ]);
  });

  it('rejects an incomplete legacy roster receipt before any mutation', async () => {
    const f = harness();
    addExtraFixtures(f);
    delete f.state.holderRoster[0].kind;
    await expect(f.run()).rejects.toThrow('missing or invalid roster kind');
    expect(f.writes).toEqual([]);
  });

  it('removes the actual report before its enrollment and preserves unrelated records', async () => {
    const f = harness();
    await f.run();
    expect(f.tables.program_holder_reports.map((row) => row.id)).toEqual([id('other-report')]);
    expect(f.tables.course_enrollments.map((row) => row.id)).toEqual([
      id('other-course-enrollment'),
    ]);
    for (const table of [
      'programs',
      'program_holders',
      'program_holder_programs',
      'program_enrollments',
      'profiles',
    ])
      expect(f.tables[table]).toEqual([]);
    expect(f.users.every((user) => user.deleted_at)).toBe(true);
    const report = f.writes.indexOf('delete:program_holder_reports');
    expect(report).toBeGreaterThan(0);
    expect(report).toBeLessThan(f.writes.lastIndexOf('delete:program_enrollments'));
    expect(f.writes.indexOf('update:profiles')).toBeLessThan(
      f.writes.indexOf('delete:program_holders'),
    );
  });

  it('safely replays after successful internal cleanup and redacted soft-deleted Auth accounts', async () => {
    const f = harness();
    await f.run();
    const before = f.writes.length;
    await f.run();
    expect(f.writes).toHaveLength(before);
  });

  it.each(['program', 'holder', 'link', 'enrollment', 'profile', 'auth'])(
    'rejects a mismatched %s before any writes',
    async (kind) => {
      const f = harness();
      if (kind === 'program') f.tables.programs[0].slug = 'real-program';
      if (kind === 'holder') f.tables.program_holders[0].features.qa_run_id = 'other-run';
      if (kind === 'link') f.tables.program_holder_programs[0].program_id = 'other-program';
      if (kind === 'enrollment') f.tables.program_enrollments[1].student_id = 'other-student';
      if (kind === 'profile') f.tables.profiles[2].email = 'real-student@example.invalid';
      if (kind === 'auth') f.users[0].app_metadata.qa_e2e = false;
      await expect(f.run()).rejects.toThrow(
        /(?:rejected mismatched|invalid or duplicate fixture receipt|mismatched Auth identity)/,
      );
      expect(f.writes).toEqual([]);
    },
  );

  it('can finish a partial teardown with missing Auth only when all remaining owned bindings verify', async () => {
    const f = harness();
    f.users.splice(2, 1);
    await f.run();
    expect(f.tables.program_enrollments).toEqual([]);
    expect(f.tables.profiles).toEqual([]);
    expect(f.db.auth.admin.deleteUser).not.toHaveBeenCalledWith(id('holderStudent'), true);
  });

  it('rejects a mismatched remaining profile even when its Auth account is already missing', async () => {
    const f = harness();
    f.users.splice(2, 1);
    f.tables.profiles[2].role = 'admin';
    await expect(f.run()).rejects.toThrow('holder-student profile');
    expect(f.writes).toEqual([]);
  });

  it('does not treat a transient Auth failure as an absent identity', async () => {
    const f = harness();
    f.setAuthError({ status: 503, message: 'Auth unavailable' });
    await expect(f.run()).rejects.toThrow('Auth unavailable');
    expect(f.writes).toEqual([]);
  });

  it('propagates a record read failure before any deletion', async () => {
    const f = harness();
    f.errors['select:program_holders'] = 'query unavailable';
    await expect(f.run()).rejects.toThrow('query unavailable');
    expect(f.writes).toEqual([]);
  });

  it.each(['program_holder_reports', 'program_holder_programs', 'program_holders', 'programs'])(
    'fails on %s deletion errors instead of certifying teardown',
    async (table) => {
      const f = harness();
      f.errors[`delete:${table}`] = 'dependency prevents deletion';
      await expect(f.run()).rejects.toThrow('dependency prevents deletion');
      expect(f.tables[table].length).toBeGreaterThan(0);
      expect(f.db.auth.admin.deleteUser).not.toHaveBeenCalled();
    },
  );

  it('can retry after a partial Auth cleanup failure without replaying deleted resources', async () => {
    const f = harness();
    const ownerIds = f.tables.profiles.map(profile=>profile.id);
    f.errors['auth:delete'] = 'temporary auth outage';
    await expect(f.run()).rejects.toThrow('temporary auth outage');
    expect(f.tables.profiles.map(profile=>profile.id)).toEqual(ownerIds);
    delete f.errors['auth:delete'];
    await f.run();
    expect(f.tables.profiles).toEqual([]);
    expect(f.users.every((user) => user.deleted_at)).toBe(true);
  });

  it('verifies actual teardown rather than trusting a successful delete response', async () => {
    const f = harness();
    f.keepRows.add('programs');
    await expect(f.run()).rejects.toThrow('QA cleanup incomplete: programs');
  });
});

describe('production bookkeeping disposable cleanup', () => {
  function bookkeepingFixture() {
    const run = '12345-2-bookkeeping';
    const f = harness(run, true);
    const learner = f.state.learner;
    f.users.splice(1);
    f.tables.profiles.splice(1);
    for (const field of ['qaProgramId', 'holderId', 'holderProgramId', 'hvacEnrollmentId', 'holderEnrollmentId', 'programHolder', 'holderStudent']) delete f.state[field];
    f.state.bookkeepingSectionId = id('chapter-two');
    f.state.bookkeepingEnrollmentId = id('bookkeeping-enrollment');
    f.state.bookkeepingProgramId = id('existing-bookkeeping-program');
    f.tables.program_enrollments = [{
      id: f.state.bookkeepingEnrollmentId, program_id: f.state.bookkeepingProgramId,
      user_id: learner.id, student_id: learner.id, email: learner.email,
      course_id: null, program_slug: 'bookkeeping', source: 'qa-e2e',
    }];
    const answer = {
      user_id: learner.id, section_id: f.state.bookkeepingSectionId, version: 1, reviewed: false,
      answers: { notes: 'Workbook persistence QA ' + run, practice1: '', practice2: '', practice3: '', nextGoal: '' },
    };
    const otherLearner = { ...answer, user_id: id('other-learner'), answers: { ...answer.answers } };
    const otherSection = { ...answer, section_id: id('other-section'), answers: { ...answer.answers } };
    f.tables.digital_workbook_responses = [answer, otherLearner, otherSection];
    return { f, answer, otherLearner, otherSection, run };
  }

  it('removes the exact disposable answer and enrollment, preserves unrelated answers and supports replay', async () => {
    const { f, otherLearner, otherSection } = bookkeepingFixture();
    await f.run();
    expect(f.tables.digital_workbook_responses).toEqual([otherLearner, otherSection]);
    expect(f.tables.program_enrollments).toEqual([]);
    expect(f.users[0].deleted_at).toBeTruthy();
    const writeCount = f.writes.length;
    await f.run();
    expect(f.writes).toHaveLength(writeCount);
  });

  it('stops before removing a later revision or deleting its learner identity', async () => {
    const { f, answer } = bookkeepingFixture();
    answer.version = 2;
    await expect(f.run()).rejects.toThrow('bookkeeping answer changed before cleanup');
    expect(f.tables.digital_workbook_responses).toContain(answer);
    expect(f.users[0].deleted_at).toBeUndefined();
  });

  it('removes the submitted self-check only when it matches the exact run', async () => {
    const { f, answer, otherLearner, otherSection, run } = bookkeepingFixture();
    const selfCheck = 'Workbook self-check QA ' + run;
    for (const unrelated of [otherLearner, otherSection]) {
      unrelated.version = 2;
      Object.assign(unrelated.answers, { selfCheck });
    }

    answer.version = 2;
    Object.assign(answer.answers, { selfCheck: 'Workbook self-check QA different-run' });
    await expect(f.run()).rejects.toThrow('bookkeeping answer changed before cleanup');
    expect(f.tables.digital_workbook_responses).toContain(answer);
    expect(f.users[0].deleted_at).toBeUndefined();

    Object.assign(answer.answers, { selfCheck });
    await f.run();
    expect(f.tables.digital_workbook_responses).toEqual([otherLearner, otherSection]);
    expect(f.tables.program_enrollments).toEqual([]);
    expect(f.users[0].deleted_at).toBeTruthy();
  });
});
