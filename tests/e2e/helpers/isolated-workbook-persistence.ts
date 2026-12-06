import { expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { emptyWorkbookAnswers } from '../../../lib/lms/workbook-validation';

const QA_DATABASE = 'https://isdgjcdabhxxozarmxta.supabase.co';
const noteLabel = 'My key ideas, words to define, and questions for my instructor';

/** Exercise server persistence only for the learner provisioned specifically for this isolated run. */
export async function verifyIsolatedWorkbookPersistence(page: Page, browser: Browser, info: TestInfo) {
  const url = new URL(page.url());
  const runId = process.env.QA_PORTAL_E2E_RUN_ID || '';
  const email = `qa-portal-e2e-${runId}-learner@qa.invalid`;
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(url.hostname);
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')).toBe(QA_DATABASE);
  expect(runId).toMatch(/^[0-9]+(?:-[a-z0-9]+)*$/i);
  expect(process.env.E2E_LEARNER_EMAIL).toBe(email);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Isolated QA write verification needs its fixture cleanup authority');
  const db = createClient(QA_DATABASE, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const identity = await page.request.get(url.origin + '/api/auth/me');
  expect(identity.status()).toBe(200);
  const session = (await identity.json()).user;
  expect(session.email).toBe(email);
  const auth = await db.auth.admin.getUserById(session.id);
  expect(auth.error).toBeNull();
  expect(auth.data.user).toMatchObject({
    id: session.id, email, app_metadata: { qa_e2e: true, qa_run_id: runId, role: 'student' },
  });

  const notes = page.getByRole('textbox', { name: noteLabel, exact: true });
  await expect(notes).toBeEditable();
  await expect(notes).toHaveValue('');
  const section = (await notes.getAttribute('id'))?.match(/^([0-9a-f-]{36})-notes$/i)?.[1];
  if (!section) throw new Error('Cannot identify the rendered workbook section');
  const stored = () => db.from('digital_workbook_responses')
    .select('answers,reviewed,version').eq('user_id', session.id).eq('section_id', section).maybeSingle();
  const before = await stored();
  expect(before.error).toBeNull();
  expect(before.data, 'Existing workbook writing must never be overwritten').toBeNull();

  const marker = `Isolated workbook save and reopen ${runId}`;
  const answers = { ...emptyWorkbookAnswers(), notes: marker };
  try {
    const result = page.waitForResponse(response =>
      response.url() === url.origin + '/api/workbooks/sections/' + section &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.answers?.notes === marker,
    );
    await notes.fill(marker);
    const response = await result;
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ section_id: section, version: 1 });
    const saved = await stored();
    expect(saved.error).toBeNull();
    expect(saved.data).toEqual({ answers, reviewed: false, version: 1 });

    // Transfer only cookies. No browser draft, session storage or cached HTML can supply the note.
    const fresh = await browser.newContext({ storageState: { cookies: await page.context().cookies(), origins: [] } });
    try {
      const secondPage = await fresh.newPage();
      expect((await secondPage.goto(url.href, { waitUntil: 'domcontentloaded' }))?.status()).toBe(200);
      await expect(secondPage).toHaveURL(url.href);
      await expect(secondPage.getByRole('textbox', { name: noteLabel, exact: true })).toHaveValue(marker);
    } finally {
      await fresh.close();
    }
  } finally {
    // A version or content change prevents this cleanup from touching a later response.
    const removed = await db.from('digital_workbook_responses').delete()
      .eq('user_id', session.id).eq('section_id', section).eq('version', 1)
      .eq('reviewed', false).contains('answers', answers);
    expect(removed.error).toBeNull();
    const remaining = await stored();
    expect(remaining.error).toBeNull();
    expect(remaining.data).toBeNull();
  }
  await info.attach('isolated-workbook-persistence', {
    contentType: 'application/json',
    body: JSON.stringify({ path: url.pathname, revision: process.env.EXPECTED_LMS_SHA, device: info.project.name,
      confirmedVersion: 1, reopenedWithCookiesOnly: true, fixtureRemoved: true }),
  });
}
