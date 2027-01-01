import { readFile, writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from '../../lib/lms/bookkeeping-workbook-contract';
import { emptyWorkbookAnswers } from '../../lib/lms/workbook-validation';
import { waitForHydratedForm } from './helpers/form-hydration';

/**
 * Isolated-QA twin of tests/e2e/bookkeeping-workbook-persistence.spec.ts.
 *
 * Same walk, same assertions, different target: the dedicated QA LMS
 * deployment (QA_WALK_ORIGIN, a Cloud Run *.run.app service) backed by
 * the isolated QA Supabase project. The production spec is pinned to the
 * production origin and the production database and must never run here;
 * this spec refuses anything except the QA database, and it is driven
 * only by scripts/qa/run-bookkeeping-walk-qa.mjs, which provisions the
 * disposable learner, supplies the fixture state file, and verifies
 * cleanup afterwards.
 *
 * Deliberate differences from the production spec, each forced by the
 * QA target's shape (see walk-pipeline/PIPELINE-NOTES.md):
 * - Origin is QA_WALK_ORIGIN; there is no second "legacy" host, so the
 *   cross-host bookmark flow becomes a same-origin bookmark re-entry
 *   (signed-out bookmark -> sign-in -> back on the workbook chapter,
 *   with the pre-sign-in browser draft still recovered).
 * - The stale session-chunk check plants only the host-scoped cookie:
 *   the shared .elevateforhumanity.org cookie scope exists only on the
 *   production custom domain; a single-host QA service sets host-only
 *   cookies, and that is the scope exercised here.
 * - The fixture enrollment carries payment_status 'paid' — the value
 *   the repo provisioner itself uses in QA mode (production disposables
 *   are 'waived'). Everything else about the fixture binding is checked
 *   exactly as production checks it.
 * - Run-id format: <run>-<attempt>-<0|1>-sva-bookkeeping, asserted below.
 * - No production-disposable opt-in flags are read or accepted.
 */

const QA_SUPABASE_URL = 'https://isdgjcdabhxxozarmxta.supabase.co';
const origin = (process.env.QA_WALK_ORIGIN ?? '').replace(/\/$/, '');
const courses = origin + '/lms/courses';
const course = courses + '/' + BOOKKEEPING_COURSE_ID;
const workbook = origin + '/workbooks/' + BOOKKEEPING_WORKBOOK_SLUG;
const noteLabel = 'My key ideas, words to define, and questions for my instructor';

test('an enrolled bookkeeping learner saves an answer and sees it after signing in again (isolated QA)', async ({
  browser, browserName, viewport, userAgent, deviceScaleFactor, hasTouch, isMobile,
}, info) => {
  // Two clean sign-ins, a competing tab, sign-out and a bookmark re-entry
  // all share the test clock. Keep the action and navigation limits
  // unchanged from the production spec.
  test.setTimeout(browserName === 'webkit' ? 240_000 : 150_000);
  expect(process.env.QA_SVA_WALK, 'QA walk must be driven by scripts/qa/run-bookkeeping-walk-qa.mjs').toBe('1');
  expect(origin, 'QA_WALK_ORIGIN must name the dedicated QA deployment').toMatch(/^https:\/\/[a-z0-9.-]+\.run\.app$/);
  const runId = process.env.QA_PORTAL_E2E_RUN_ID ?? '';
  expect(runId).toMatch(/^[0-9]+-[0-9]+-[0-2]-sva-bookkeeping$/);
  const project = info.project.name;
  expect(['desktop-chrome', 'android-chrome']).toContain(project);
  expect(project).toBe(process.env.QA_BOOKKEEPING_PROJECT);
  const mobile = project !== 'desktop-chrome';
  expect(browserName).toBe('chromium');
  expect(Boolean(isMobile)).toBe(mobile);
  expect(Boolean(hasTouch)).toBe(mobile);
  const deviceContext = { viewport, userAgent, deviceScaleFactor, hasTouch, isMobile };
  const database = QA_SUPABASE_URL;
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')).toBe(database);
  const db = createClient(database, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const fixture = JSON.parse(await readFile(process.env.QA_PORTAL_E2E_STATE_PATH!, 'utf8'));
  expect(fixture.runId).toBe(runId);
  const learner = fixture.learner;
  const email = 'qa-portal-e2e-' + runId + '-learner@qa.invalid';
  const identity = await db.auth.admin.getUserById(learner.id);
  expect(identity.error).toBeNull();
  expect(identity.data.user).toMatchObject({ id: learner.id, email, app_metadata: {
    qa_e2e: true, qa_run_id: runId, role: 'student',
  } });
  expect(learner.email).toBe(email);
  const enrollment = await db.from('program_enrollments').select('id').eq('id', fixture.bookkeepingEnrollmentId)
    .eq('user_id', learner.id).eq('student_id', learner.id).is('course_id', null).eq('program_id', fixture.bookkeepingProgramId)
    .eq('program_slug', 'bookkeeping')
    .eq('payment_status', 'paid').eq('source', 'qa-e2e').single();
  expect(enrollment.error).toBeNull();

  const section = fixture.bookkeepingSectionId;
  const workbookSection = await db.from('digital_workbook_sections')
    .select('lesson_id, section_number').eq('id', section).single();
  expect(workbookSection.error).toBeNull();
  expect(workbookSection.data).toMatchObject({ lesson_id: expect.stringMatching(/^[a-f0-9-]{36}$/), section_number: 2 });
  const workbookLessonId = workbookSection.data!.lesson_id!;
  const workbookLessonUrl = course + '/lessons/' + workbookLessonId;
  const responseRow = () => db.from('digital_workbook_responses').select('answers,reviewed,version')
    .eq('user_id', learner.id).eq('section_id', section).maybeSingle();
  const progressRows = async () => {
    const rows = await db.from('lesson_progress').select('lesson_id,completed').eq('user_id', learner.id)
      .eq('course_id', BOOKKEEPING_COURSE_ID).order('lesson_id');
    expect(rows.error).toBeNull();
    return rows.data!;
  };
  const before = await responseRow();
  expect(before.error).toBeNull();
  expect(before.data, 'A new fixture must start without a stored answer').toBeNull();
  const baseline = await progressRows();
  const expectedSha = process.env.EXPECTED_LMS_SHA;
  expect(expectedSha).toMatch(/^[a-f0-9]{40}$/);
  async function verifySignedOut(page: Page) {
    expect(page.viewportSize()).toEqual(viewport);
    if (mobile) {
      const agent = await page.evaluate(() => navigator.userAgent);
      expect(agent).toMatch(/Android/);
    }
    await verifyRevision(page);
    expect((await page.request.get(origin + '/api/auth/me')).status()).toBe(401);
  }
  async function verifyRevision(page: Page) {
    const health = await page.request.get(origin + '/api/health', { maxRedirects: 0, timeout: 15_000 });
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ service: 'lms', ready: true, commit: expectedSha });
  }
  async function activate(locator: Locator) {
    if (mobile) await locator.tap();
    else await locator.click();
  }
  async function activateAndExpectUrl(page: Page, locator: Locator, url: string) {
    await activate(locator);
    // One re-tap mirrors a learner tapping again when a heavy course or
    // lesson payload is slow to commit; the full assertion must still pass.
    // (Dec 26, 2026 regression hunt: single clicks stalled past the wait at
    // different steps across runs — dashboard-to-course on one build,
    // course-to-workbook-lesson on the next — in otherwise fast sessions,
    // and the persistence assertions below were never reached.)
    await expect(page).toHaveURL(url, { timeout: 15_000 }).catch(async () => {
      await activate(locator);
      await expect(page).toHaveURL(url, { timeout: 45_000 });
    });
  }
  async function signIn(page: Page, withStaleChunks = false) {
    const login = new URL(page.url());
    expect(login.origin).toBe(origin);
    expect(login.pathname).toBe('/login');
    const submit = page.locator('button[type="submit"]').first();
    await waitForHydratedForm(submit, 30000);
    const emailInput = page.locator('input[type="email"]').first();
    if (mobile) {
      // WebKit may report zero hardware touch points on a Linux runner. Observe
      // the actual tap on the empty, hydrated field before entering credentials.
      const receipt = await emailInput.evaluateHandle(input => {
        const observed = { trusted: false, contacts: 0 };
        input.addEventListener('touchstart', event => {
          observed.trusted = event.isTrusted;
          observed.contacts = (event as TouchEvent).touches.length;
        }, { once: true, passive: true });
        return observed;
      });
      try {
        await emailInput.tap();
        expect(await receipt.jsonValue()).toMatchObject({ trusted: true, contacts: 1 });
        await expect(emailInput).toBeFocused();
      } finally {
        await receipt.dispose();
      }
    }
    await emailInput.fill(email);
    await page.locator('input[type="password"]').first().fill(learner.password);
    if (!withStaleChunks) {
      await activate(submit);
      return;
    }

    const context = page.context();
    const projectRef = new URL(database).hostname.split('.')[0];
    const chunk = `sb-${projectRef}-auth-token.4`;
    const staleValue = 'qa-obsolete-session-tail';
    // QA deviation (see header): the production spec also plants the chunk
    // on the shared .elevateforhumanity.org domain and asserts both scopes
    // are cleared. The QA service is a single *.run.app host and sets
    // host-only cookies, so only the host scope exists to clear.
    await context.addCookies([
      { name: chunk, value: staleValue, url: login.origin, secure: true, httpOnly: true },
    ]);
    const staleCount = async () => (await context.cookies(login.origin))
      .filter(cookie => cookie.name === chunk && cookie.value === staleValue).length;
    expect(await staleCount()).toBe(1);

    const signInResponse = page.waitForResponse(response =>
      response.url() === new URL('/api/auth/signin', login).href && response.request().method() === 'POST',
    );
    await activate(submit);
    const response = await signInResponse;
    expect(response.ok()).toBe(true);
    const expiries = (await response.headerValues('set-cookie'))
      .filter(header => header.startsWith(`${chunk}=;`) && /;\s*max-age=0(?:;|$)/i.test(header));
    expect(expiries.some(header => !/;\s*domain=/i.test(header))).toBe(true);
    expect(await staleCount()).toBe(0);
  }
  async function verifyLearner(page: Page) {
    const me = await page.request.get(new URL('/api/auth/me', page.url()).href, { maxRedirects: 0 });
    expect(me.status()).toBe(200);
    expect(await me.json()).toMatchObject({ user: { id: learner.id, email }, profile: { role: 'student' } });
  }
  async function checkAssignedCourse(page: Page) {
    await expect(page).toHaveURL(courses, { timeout: 45_000 });
    const expectedPath = new URL(course).pathname;
    const assignedCourse = page.getByRole('link', { name: 'Continue', exact: true })
      .and(page.locator(`a[href="${expectedPath}"]`));
    await expect(assignedCourse).toHaveCount(1);
    await expect(assignedCourse).toHaveAttribute('href', expectedPath);
    await activateAndExpectUrl(page, assignedCourse, course);
    await verifyLearner(page);
    return checkCourseProgress(page);
  }
  async function checkCourseProgress(page: Page) {
    const progress = page.getByRole('progressbar', { name: 'Published lesson completion' });
    await expect(progress).toHaveAttribute('value', String(baseline.filter(row => row.completed).length));
    await expect(progress).toHaveAttribute('max', /^[1-9][0-9]*$/);
    return progress.getAttribute('max');
  }
  async function openLessonFromDashboard(page: Page) {
    const dashboard = origin + '/lms/dashboard';
    await page.goto(dashboard, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(dashboard, { timeout: 45_000 });
    await verifyLearner(page);
    const studyGuide = page.getByRole('region', { name: 'Bookkeeping study steps' });
    const dashboardCourse = studyGuide.getByRole('link', { name: 'Open my bookkeeping course and workbook', exact: true });
    await expect(dashboardCourse).toHaveAttribute('href', new URL(course).pathname);
    await activateAndExpectUrl(page, dashboardCourse, course);
    await verifyLearner(page);
    const published = await checkCourseProgress(page);

    const nextLesson = page.getByRole('region', { name: 'Your course progress' })
      .getByRole('link', { name: /^(Start|Continue) course:/ });
    const lessonPrefix = new URL(course).pathname + '/lessons/';
    await expect(nextLesson).toHaveAttribute('href', new RegExp('^' + lessonPrefix + '[a-f0-9-]{36}$'));
    const path = (await nextLesson.getAttribute('href'))!;
    const lessonId = path.slice(lessonPrefix.length);
    const expected = await db.from('course_lessons').select('title').eq('id', lessonId)
      .eq('course_id', BOOKKEEPING_COURSE_ID).eq('is_published', true).single();
    expect(expected.error).toBeNull();
    await activateAndExpectUrl(page, nextLesson, origin + path);
    await expect(page.getByRole('heading', { level: 1, name: expected.data!.title, exact: true })).toBeVisible();
    await verifyLearner(page);

    const back = page.getByRole('link', { name: /^Back to / })
      .and(page.locator(`a[href="${new URL(course).pathname}"]`));
    await activate(back);
    await expect(page).toHaveURL(course, { timeout: 45_000 });
    await expect(studyGuide).toBeVisible();
    await verifyLearner(page);
    expect(await progressRows()).toEqual(baseline);
    return { lessonId, published };
  }
  async function openLessonWorkbook(page: Page) {
    const view = page.getByRole('button', { name: '2. Reading & workbook', exact: true });
    await activate(view);
    await expect(view).toHaveAttribute('aria-pressed', 'true');
  }
  const marker = 'Workbook persistence QA ' + runId;
  const selfCheckMarker = 'Workbook self-check QA ' + runId;
  const notes = (page: Page) => page.getByRole('textbox', { name: noteLabel, exact: true });
  const selfCheck = (page: Page) => page.getByRole('textbox', { name: 'Your self-check answer' });
  const first = await browser.newContext(deviceContext);
  const target = new URL(workbook);
  target.hash = 'section-' + section;
  let bookmarkLink: URL;
  let published;
  let openedLessonId: string;
  try {
    const page = await first.newPage();
    await verifySignedOut(page);
    // Open the canonical link a learner actually receives before visiting the course catalog.
    await page.goto(workbook, { waitUntil: 'domcontentloaded' });
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(new URL(workbook).pathname);
    await signIn(page, true);
    await expect(page).toHaveURL(workbook, { timeout: 45_000 });
    await expect(page.locator('#workbook-section')).toBeVisible();
    const navigation = await openLessonFromDashboard(page);
    published = navigation.published;
    openedLessonId = navigation.lessonId;
    const lessonLink = page.locator(`a[href="${new URL(workbookLessonUrl).pathname}"]`).first();
    await activateAndExpectUrl(page, lessonLink, workbookLessonUrl);
    await verifyLearner(page);
    await openLessonWorkbook(page);
    await expect(notes(page)).toHaveAttribute('id', section + '-notes');
    await expect(notes(page)).toHaveValue('');
    const saved = page.waitForResponse(r => r.url() === origin + '/api/workbooks/sections/' + section &&
      r.request().method() === 'POST' && r.request().postDataJSON()?.answers?.notes === marker);
    await notes(page).fill(marker);
    const receipt = await saved;
    expect(receipt.status()).toBe(200);
    expect(await receipt.json()).toMatchObject({ section_id: section, version: 1 });
    const stored = await responseRow();
    expect(stored.error).toBeNull();
    expect(stored.data).toEqual({ answers: { ...emptyWorkbookAnswers(), notes: marker }, reviewed: false, version: 1 });
    await selfCheck(page).fill(selfCheckMarker);
    await expect(page.getByText('Submit this draft to save it to your account.')).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openLessonWorkbook(page);
    await expect(selfCheck(page)).toHaveValue(selfCheckMarker);
    expect((await responseRow()).data?.version).toBe(1);
    const olderTab = await first.newPage();
    const olderSelfCheck = 'Older browser-only self-check ' + runId;
    await olderTab.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await openLessonWorkbook(olderTab);
    await expect(selfCheck(olderTab)).toHaveValue('');
    await selfCheck(olderTab).fill(olderSelfCheck);
    await expect(olderTab.getByText('Submit this draft to save it to your account.')).toBeVisible();
    // The dedicated self-check action and the combined save action are distinct.
    const submitSelfCheck = page.getByRole('button', { name: 'Submit self-check', exact: true });
    await expect(submitSelfCheck).toHaveCount(1);
    const [checkReceipt] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/api/workbooks/sections/' + section &&
        r.request().method() === 'POST' && r.request().postDataJSON()?.answers?.selfCheck === selfCheckMarker),
      activate(submitSelfCheck),
    ]);
    expect(checkReceipt.status()).toBe(200);
    expect(await checkReceipt.json()).toMatchObject({ section_id: section, version: 2 });
    await expect(page.getByText('Self-check submitted and saved to your account.')).toBeVisible();
    expect((await responseRow()).data).toEqual({
      answers: { ...emptyWorkbookAnswers(), notes: marker, selfCheck: selfCheckMarker },
      reviewed: false,
      version: 2,
    });
    // The other tab reloads after a newer submission. Its stale draft must
    // remain a recovery copy and must not become the active submit value.
    await olderTab.reload({ waitUntil: 'domcontentloaded' });
    await openLessonWorkbook(olderTab);
    await expect(selfCheck(olderTab)).toHaveValue(selfCheckMarker);
    await expect(olderTab.getByRole('textbox', { name: 'Older self-check draft (not submitted)' }))
      .toHaveValue(olderSelfCheck);
    expect((await responseRow()).data?.version).toBe(2);
    const activeReplacement = 'New browser-only self-check ' + runId;
    await selfCheck(olderTab).fill(activeReplacement);
    await olderTab.reload({ waitUntil: 'domcontentloaded' });
    await openLessonWorkbook(olderTab);
    await expect(selfCheck(olderTab)).toHaveValue(activeReplacement);
    await expect(olderTab.getByRole('textbox', { name: 'Older self-check draft (not submitted)' }))
      .toHaveValue(olderSelfCheck);
    expect((await responseRow()).data?.answers?.selfCheck).toBe(selfCheckMarker);
    await olderTab.close();
    // Keep the backward-compatibility check for existing standalone bookmarks.
    await page.goto(target.href, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(target.href, { timeout: 45_000 });
    await expect(page.locator('#workbook-section')).toHaveValue(section);
    await expect(notes(page)).toHaveValue(marker);
    await expect(selfCheck(page)).toHaveValue(selfCheckMarker);
    bookmarkLink = new URL(page.url());
    await page.goto(origin + '/lms/settings', { waitUntil: 'domcontentloaded' });
    const signOutReceipt = page.waitForResponse(response =>
      response.url() === origin + '/api/auth/signout' && response.request().method() === 'POST');
    await activate(page.getByRole('button', { name: /sign out of your account on this device/i }));
    const signOut = await signOutReceipt;
    expect(signOut.status()).toBe(303);
    expect(new URL(signOut.headers().location, origin).pathname).toBe('/');
    // Wait for the browser to actually land on the signed-out landing page
    // before sampling /api/auth/me: the 303 targets '/', and the root route
    // redirects a signed-out browser on to '/login', which is the committed
    // URL that proves the browser has committed the 303 response's cookie
    // deletions, so the poll below measures the session state itself instead
    // of cookie-jar propagation racing the poll's default window.
    await page.waitForURL((url) => url.origin === origin && url.pathname === '/login');
    await expect.poll(async () => (await page.request.get(origin + '/api/auth/me')).status()).toBe(401);
  } finally {
    await first.close();
  }
  const fresh = await browser.newContext(deviceContext);
  try {
    const page = await fresh.newPage();
    await verifySignedOut(page);
    // Enter the standalone bookmark while signed out. Navigate through the
    // actual sign-in screen; direct browser navigation after login would
    // mask a lost chapter. (Production performs this re-entry on the
    // legacy host; the QA deployment is a single host, so the bookmark is
    // re-entered on the same origin — see the header note.)
    await page.goto(bookmarkLink.href, { waitUntil: 'domcontentloaded' });
    const loginUrl = new URL(page.url());
    expect(loginUrl.origin).toBe(origin);
    expect(loginUrl.pathname).toBe('/login');
    expect((await page.request.get(origin + '/api/auth/me', { maxRedirects: 0 })).status()).toBe(401);
    // Model a browser-only draft that existed before reauthentication. Seeding
    // after login would pass even if the actual login discarded that draft.
    const draftMarker = 'Unsaved legacy workbook draft ' + runId;
    const draftKey = 'workbook-unsaved:' + learner.id + ':' + section;
    await page.evaluate(({ key, answers }) => {
      sessionStorage.setItem(key, JSON.stringify({ answers, reviewed: false, expectedVersion: 0 }));
    }, {
      key: draftKey,
      answers: { ...emptyWorkbookAnswers(), notes: draftMarker },
    });
    await signIn(page);
    await expect(page).toHaveURL(bookmarkLink.href, { timeout: 45_000 });
    await expect(page.locator('#workbook-section')).toHaveValue(section);
    await expect(notes(page)).toHaveAttribute('id', section + '-notes');
    await expect(notes(page)).toHaveValue(marker);
    await expect(selfCheck(page)).toHaveValue(selfCheckMarker);
    await verifyRevision(page);
    const identity = await page.request.get(origin + '/api/auth/me', { maxRedirects: 0 });
    expect(identity.status()).toBe(200);
    expect(await identity.json()).toMatchObject({ user: { id: learner.id }, profile: { role: 'student' } });
    await expect.poll(() => page.evaluate(key => sessionStorage.getItem(key), draftKey)).toContain(draftMarker);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(bookmarkLink.href, { timeout: 45_000 });
    await activate(page.getByText('Copy unsaved answers from this browser', { exact: true }));
    await expect(page.getByRole('textbox', { name: 'Unsaved workbook recovery copy' })).toHaveValue(new RegExp(draftMarker));
    expect((await responseRow()).data?.version).toBe(2);
    await expect(notes(page)).toHaveValue(marker);
    await page.goto(courses, { waitUntil: 'domcontentloaded' });
    expect(await checkAssignedCourse(page)).toBe(published);
    await page.goto(workbookLessonUrl, { waitUntil: 'domcontentloaded' });
    await verifyLearner(page);
    await openLessonWorkbook(page);
    await expect(notes(page)).toHaveValue(marker);
    await expect(selfCheck(page)).toHaveValue(selfCheckMarker);
    expect(await progressRows()).toEqual(baseline);
    // Do not issue a receipt if a rollout crossed the two sessions.
    await verifyRevision(page);
  } finally {
    await fresh.close();
  }
  const evidence = { openedLessonId, workbookLessonId, integratedWorkbookRecoveredAfterSignIn: true, dashboardCourseLessonReturned: true, project, browserName, viewport, mobile, revision: expectedSha, courseId: BOOKKEEPING_COURSE_ID, workbook: BOOKKEEPING_WORKBOOK_SLUG,
    freshSignIns: 2, staleCookieScopesCleared: 1, signedOut: true, resumedChapter: 2, bookmarkChapterReturned: true, draftRecoveredAfterSignIn: true, servingRevision: expectedSha, savedVersion: 2, selfCheckDraftRecovered: true, selfCheckReopenedAfterSignIn: true, selfCheckOlderDraftPreserved: true, unsavedRecoveryOpenedOnWorkbookTab: true, courseCatalogSingleContinueChecked: true, settingsSignOutVerified: true, progressUnchanged: true, completedLessons: baseline.filter(row => row.completed).length,
    publishedLessons: Number(published) };
  const evidenceFile = info.outputPath('bookkeeping-persistence.json');
  await writeFile(evidenceFile, JSON.stringify(evidence));
  await info.attach('bookkeeping-persistence', { contentType: 'application/json', path: evidenceFile });
});
