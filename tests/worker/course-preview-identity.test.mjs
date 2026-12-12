import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function compileModule(filename) {
  const source = readFileSync(new URL(`../../lib/admin/${filename}`, import.meta.url), 'utf8');
  const { outputText, diagnostics } = ts.transpileModule(source, {
    fileName: filename,
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  assert.equal(diagnostics?.length ?? 0, 0, (diagnostics ?? []).map(
    diagnostic => filename + ': ' + ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  ).join('\n'));
  const initialize = new Function('require', 'exports', outputText);
  return (imports) => {
    const exports = {};
    initialize((specifier) => {
      assert.ok(Object.hasOwn(imports, specifier), `Unexpected import in ${filename}: ${specifier}`);
      return imports[specifier];
    }, exports);
    return exports;
  };
}

const loadCoursePreview = compileModule('course-preview.ts');
const loadCoursePreviewCookie = compileModule('course-preview-cookie.ts');

function fixture({ userId = null, authError = null, handoff = null, portalActor = null,
  role = 'admin', suspended = false, active = true, enrolled = true, enrollmentError = null, assignedCourse = null } = {}) {
  const reads = [], subjects = [], assignments = [];
  const db = { from(table) {
    reads.push(table);
    const q = { select() { return q; }, eq() { return q; }, is() { return q; },
      async maybeSingle() { return table === 'profiles'
        ? { data: { role, suspended, is_active: active } }
        : { data: enrolled ? { id: 'enrollment' } : null, error: enrollmentError }; } };
    return q;
  } };
  const handoffModule = { verifyPortalPreviewHandoff: () => handoff };
  const cookieModule = loadCoursePreviewCookie({ './portal-preview-handoff': handoffModule });
  const preview = loadCoursePreview({
    'server-only': {},
    'next/headers': {
      cookies: async () => ({
        get(name) {
          assert.equal(name, cookieModule.COURSE_PREVIEW_COOKIE);
          return { value: 'cookie' };
        },
      }),
    },
    '@/lib/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: authError }) },
      }),
    },
    '@/lib/auth/resolve-session': {
      getVerifiedUser: async (client) => {
        const { data, error } = await client.auth.getUser();
        const user = data?.user ?? null;
        return user
          ? { status: 'authenticated', user, error: null, refreshed: false }
          : { status: 'anonymous', user: null, error: error ?? null, refreshed: false };
      },
    },
    '@/lib/supabase/admin': { requireAdminClient: async () => db },
    './course-preview-cookie': cookieModule,
    './portal-preview-handoff': handoffModule,
    '@/lib/apprenticeship/runtime-context': {
      async resolveApprenticeshipRuntimeContext(client, options) {
        assert.equal(client, db);
        assignments.push(options);
        return assignedCourse ? { enrollment: { course_id: assignedCourse } } : null;
      },
    },
    './portal-preview': {
      async resolvePortalPreviewSubject(_, authenticatedId) {
        subjects.push(authenticatedId);
        const previewing = Boolean(portalActor && (!authenticatedId || authenticatedId === portalActor));
        return { userId: previewing ? 'selected-learner' : authenticatedId, previewing };
      },
    },
  });
  assert.equal(preview.COURSE_PREVIEW_COOKIE, 'elevate_course_preview');
  return { reads, subjects, assignments, resolve: preview.resolveCoursePreview };
}

for (const userId of ['amanda', 'other-apprentice', 'student', 'host-shop', 'program-holder']) {
  test(`retained course preview cannot override signed-in ${userId}`, async () => {
    const f = fixture({ userId, handoff: { actorId: 'admin', targetId: 'course' } });
    assert.equal((await f.resolve('course')).active, false);
    assert.deepEqual(f.reads, []);
  });
  test(`retained portal preview cannot override signed-in ${userId}`, async () => {
    const f = fixture({ userId, portalActor: 'admin' });
    assert.equal((await f.resolve('course')).active, false);
    assert.deepEqual(f.subjects, [userId]);
    assert.ok(!f.reads.includes('course_enrollments'));
  });
}
test('matching authenticated administrator retains course review', async () => {
  const f = fixture({ userId: 'admin', handoff: { actorId: 'admin', targetId: 'course' } });
  assert.equal((await f.resolve('course')).active, true);
});
test('signed cross-service review still works without a local session', async () => {
  const f = fixture({ authError: { name: 'AuthSessionMissingError' }, handoff: { actorId: 'admin', targetId: 'course' } });
  assert.equal((await f.resolve('course')).active, true);
});
test('auth service failures cannot fall back to cookie-only review', async () => {
  const f = fixture({ authError: { name: 'AuthRetryableFetchError' }, handoff: { actorId: 'admin', targetId: 'course' } });
  assert.equal((await f.resolve('course')).active, false);
  assert.deepEqual(f.reads, []);
});
for (const options of [{ role: 'student' }, { suspended: true }, { active: false }]) {
  test(`administrator role and account checks remain enforced: ${JSON.stringify(options)}`, async () => {
    const f = fixture({ ...options, handoff: { actorId: 'admin', targetId: 'course' } });
    assert.equal((await f.resolve('course')).active, false);
  });
}
test('another course cannot reuse the course review token', async () => {
  const f = fixture({ userId: 'admin', handoff: { actorId: 'admin', targetId: 'other-course' } });
  assert.equal((await f.resolve('course')).active, false);
});
for (const options of [{ enrolled: false }, { enrollmentError: Error('unavailable') }]) {
  test('portal preview denies missing enrollment without assignment or failed enrollment lookup', async () => {
    const f = fixture({ ...options, userId: 'admin', portalActor: 'admin' });
    assert.equal((await f.resolve('course')).active, false);
  });
}
test('valid portal preview uses the authenticated administrator identity', async () => {
  const f = fixture({ userId: 'admin', portalActor: 'admin' });
  assert.equal((await f.resolve('course')).active, true);
  assert.deepEqual(f.subjects, ['admin']);
});

test('verified portal preview can inspect only its exact assigned draft course', async () => {
  const f = fixture({ userId: 'admin', portalActor: 'admin', enrolled: false, assignedCourse: 'draft-course' });
  assert.equal((await f.resolve('draft-course')).active, true);
  assert.deepEqual(f.assignments, [
    { userId: 'selected-learner', requireRegisteredStandard: false, previewing: true },
  ]);
  assert.equal((await f.resolve('unrelated-course')).active, false);
});
test('operational assignment cannot bypass failed enrollment lookup or ordinary learner authorization', async () => {
  const unavailable = fixture({ userId: 'admin', portalActor: 'admin', enrolled: false, assignedCourse: 'course', enrollmentError: Error('unavailable') });
  assert.equal((await unavailable.resolve('course')).active, false);
  assert.deepEqual(unavailable.assignments, []);
  const learner = fixture({ userId: 'student', portalActor: 'admin', enrolled: false, assignedCourse: 'course' });
  assert.equal((await learner.resolve('course')).active, false);
  assert.deepEqual(learner.assignments, []);
});
