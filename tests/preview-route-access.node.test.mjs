import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Public-exposure regression pin for audit finding PF-4 (Dec 13, 2026).
//
// /preview/barber-videos was a PUBLIC page with no auth check that read
// production course_lessons through the service-role (admin) client and
// printed every lesson's full playback URL. The fix gates the page with
// requireRole(['admin', 'super_admin', 'staff']) — the same boundary the
// sibling partners admin pages in the marketing app use before touching
// the admin client.
//
// This pin fails if:
//   1. the barber-videos preview page exists but its authorization guard
//      is missing, runs after the admin client is obtained, or the page
//      is labelled public again;
//   2. any file in the marketing /preview family imports the service-role
//      admin client without calling an authorization guard;
//   3. any rendered page (page.tsx) in any app combines the service-role
//      admin client with production course-media references (video_url,
//      the barber playback resolver, or course_lessons video reads)
//      without an authorization guard.
//
// Scope note: API route handlers (route.ts) are excluded from sweep 3 by
// design — they authenticate through other established mechanisms this
// static pin cannot see (the admin app's middleware session gate, LMS
// session checks that return 401, CRON_SECRET bearer checks in-handler).
// Rendered pages have no such invisible layer in this codebase: every
// legitimate admin-client page calls a guard in its own source, which is
// exactly the invariant PF-4 violated.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.turbo', 'dist', 'out']);

// Recognized in-source authorization guards. requireAdminClient is
// deliberately NOT in this list: it constructs the privileged client, it
// does not authorize anyone.
const GUARD_CALL =
  /\b(requireRole|apiRequireAdmin|requireApiRole|requirePortalAccess|requireCaseManagerPortal|requireParentPortal|builderGuard|requireOrgAccess|getVerifiedUser|requireUser|requireAuth|requireProgramHolder|requireOrgAdmin|requireAdmin|assertAdmin)\s*\(/;

const ADMIN_CLIENT_CALL = /\b(getAdminClient|requireAdminClient)\s*\(/;
const ADMIN_CLIENT_IMPORT = /from\s+['"]@\/lib\/supabase\/admin['"]/;
const COURSE_MEDIA_REF =
  /video_url|resolveBarberLessonVideoUrl|\.from\(\s*['"]course_lessons['"]\s*\)/;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

function read(rel) {
  return readFileSync(join(repoRoot, rel), 'utf8');
}

const BARBER_VIDEOS_PAGE = 'apps/marketing/app/preview/barber-videos/page.tsx';

test('barber-videos preview is admin/staff gated before the service-role client is used', () => {
  // Removal of the route is an equally valid fix; only an existing,
  // ungated page fails.
  if (!existsSync(join(repoRoot, BARBER_VIDEOS_PAGE))) return;
  const source = read(BARBER_VIDEOS_PAGE);

  assert.doesNotMatch(
    source,
    /PUBLIC ROUTE/,
    'barber-videos preview is labelled a public route again',
  );

  const guardIndex = source.search(/\brequireRole\s*\(/);
  assert.notEqual(
    guardIndex,
    -1,
    'barber-videos preview does not call requireRole — the PF-4 exposure is back',
  );
  assert.match(
    source,
    /requireRole\(\s*\[\s*'admin'/,
    'barber-videos preview must be restricted to admin/staff roles',
  );

  const clientIndex = source.search(ADMIN_CLIENT_CALL);
  assert.notEqual(clientIndex, -1, 'expected the page to use the admin client behind the gate');
  assert.ok(
    guardIndex < clientIndex,
    'requireRole must run before getAdminClient/requireAdminClient is called',
  );
});

test('no file in the marketing /preview family uses the service-role client without a guard', () => {
  const previewRoot = join(repoRoot, 'apps/marketing/app/preview');
  if (!existsSync(previewRoot)) return;
  const offenders = [];
  for (const file of walk(previewRoot)) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(file, 'utf8');
    if (ADMIN_CLIENT_IMPORT.test(source) && ADMIN_CLIENT_CALL.test(source) && !GUARD_CALL.test(source)) {
      offenders.push(relative(repoRoot, file));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Unguarded service-role use in /preview routes: ${offenders.join(', ')}`,
  );
});

test('no rendered page combines the service-role client with production course media without a guard', () => {
  const offenders = [];
  for (const app of ['apps/marketing/app', 'apps/admin/app', 'apps/lms/app']) {
    const abs = join(repoRoot, app);
    if (!existsSync(abs)) continue;
    for (const file of walk(abs)) {
      if (!/(^|\/)page\.tsx$/.test(file)) continue;
      const source = readFileSync(file, 'utf8');
      if (
        ADMIN_CLIENT_IMPORT.test(source) &&
        ADMIN_CLIENT_CALL.test(source) &&
        COURSE_MEDIA_REF.test(source) &&
        !GUARD_CALL.test(source)
      ) {
        offenders.push(relative(repoRoot, file));
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Pages exposing production course media through the service-role client without authorization: ${offenders.join(', ')}`,
  );
});
