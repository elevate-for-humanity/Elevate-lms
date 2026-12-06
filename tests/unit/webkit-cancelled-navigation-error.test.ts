import { expect, it } from 'vitest';
import { isConfirmedWebKitCancellation, isTrackedClientRead, isSettlingClientRead } from '../e2e/helpers/browser-runtime-errors';
const url = 'https://lms.elevateforhumanity.org/api/health/build-version';
const error = { message: '/lms.elevateforhumanity.org/api/health/build-version due to access control checks.', stack: `Fetch API cannot load ${url} due to access control checks.\n at navigation`, time: 1000 };
const cancelled = { url, errorText: 'Load request cancelled', time: 1001 };
it('recognizes a WebKit error backed by the exact canceled request', () => {
  expect(isConfirmedWebKitCancellation(error, [cancelled], 'webkit')).toBe(true);
});
it('recognizes the production WebKit format (scheme-less URL in message, empty stack)', () => {
  // Reproduced from employer-onboarding on iPhone WebKit: the page error carries
  // the URL in message without a scheme and the stack is empty.
  const production = {
    message: '/lms.elevateforhumanity.org/api/notifications/preferences due to access control checks.',
    stack: '',
    time: 1000,
  };
  const pref = {
    url: 'https://lms.elevateforhumanity.org/api/notifications/preferences',
    errorText: 'Load request cancelled',
    time: 1001,
  };
  expect(isConfirmedWebKitCancellation(production, [pref], 'webkit')).toBe(true);
  // Still a failure when the same message has no paired cancellation.
  expect(isConfirmedWebKitCancellation(production, [], 'webkit')).toBe(false);
});
it('keeps CORS failures without cancellation evidence as failures', () => {
  expect(isConfirmedWebKitCancellation(error, [], 'webkit')).toBe(false);
  expect(isConfirmedWebKitCancellation(error, [{ ...cancelled, errorText: 'Access control check failed' }], 'webkit')).toBe(false);
});
it('keeps unrelated requests and stale cancellation evidence as failures', () => {
  expect(isConfirmedWebKitCancellation(error, [{ ...cancelled, url: url + '/other' }], 'webkit')).toBe(false);
  expect(isConfirmedWebKitCancellation(error, [{ ...cancelled, time: 1500 }], 'webkit')).toBe(false);
});
it('never hides JavaScript exceptions or errors from other browsers', () => {
  const jsError = { message: 'TypeError: undefined is not an object', stack: 'TypeError: undefined is not an object\n at page', time: 1000 };
  expect(isConfirmedWebKitCancellation(jsError, [cancelled], 'webkit')).toBe(false);
  expect(isConfirmedWebKitCancellation(error, [cancelled], 'chromium')).toBe(false);
});

// Reproduced from the employer-onboarding iPhone-WebKit run: WebKit reported
// "/cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user due to access control checks."
// three times, but the trace showed 19 identical requests all returning HTTP
// 200 and zero cancelled requests. The page error is a spurious abort report.
it('recognizes a WebKit abort report when the same URL completed successfully', () => {
  const authError = {
    message: '/cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user due to access control checks.',
    stack: 'Fetch API cannot load https://cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user due to access control checks.',
    time: 1000,
  };
  const completed = {
    url: 'https://cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user',
    status: 200,
    time: 900,
  };
  expect(isConfirmedWebKitCancellation(authError, [], 'webkit', [completed])).toBe(true);
});
it('still fails when the same URL never returned a success status', () => {
  const authError = {
    message: '/cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user due to access control checks.',
    stack: '',
    time: 1000,
  };
  // A 4xx/5xx response is not proof the app's read worked.
  expect(isConfirmedWebKitCancellation(authError, [], 'webkit', [
    { url: 'https://cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user', status: 403, time: 900 },
  ])).toBe(false);
  // A successful response for a different path proves nothing about this URL.
  expect(isConfirmedWebKitCancellation(authError, [], 'webkit', [
    { url: 'https://cuxzzpsyufcewtmicszk.supabase.co/auth/v1/other', status: 200, time: 900 },
  ])).toBe(false);
  // No evidence at all remains a failure.
  expect(isConfirmedWebKitCancellation(authError, [], 'webkit', [])).toBe(false);
});
it('does not use completed-request evidence for non-WebKit browsers', () => {
  const authError = {
    message: '/cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user due to access control checks.',
    stack: '',
    time: 1000,
  };
  const completed = { url: 'https://cuxzzpsyufcewtmicszk.supabase.co/auth/v1/user', status: 200, time: 900 };
  expect(isConfirmedWebKitCancellation(authError, [], 'chromium', [completed])).toBe(false);
});

// Nov 9 iPhone-WebKit production trace: nine GET 200 responses for this exact
// app notification route despite scheme-less WebKit access-control page errors.
it('tracks only authorized exact GET read endpoints', () => {
  const auth = 'https://cuxzzpsyufcewtmicszk.supabase.co';
  const app = 'https://lms.elevateforhumanity.org';
  expect(isTrackedClientRead(app + '/api/notifications/preferences', 'GET', auth, app)).toBe(true);
  expect(isTrackedClientRead(auth + '/auth/v1/user', 'GET', auth, app)).toBe(true);
  expect(isTrackedClientRead(auth + '/rest/v1/notifications?select=id', 'GET', auth, app)).toBe(true);
  expect(isTrackedClientRead(app + '/api/notifications/preferences', 'POST', auth, app)).toBe(false);
  expect(isTrackedClientRead('https://evil.example/api/notifications/preferences', 'GET', auth, app)).toBe(false);
  expect(isTrackedClientRead(app + '/api/admin/users', 'GET', auth, app)).toBe(false);
  expect(isTrackedClientRead(app + '/api/notifications/preferences/other', 'GET', auth, app)).toBe(false);
  expect(isTrackedClientRead('not-a-url', 'GET', auth, app)).toBe(false);
});

it('requires recent exact successful notification GET evidence, not stale or unrelated 2xx', () => {
  const url = 'https://lms.elevateforhumanity.org/api/notifications/preferences';
  const reported = { message: '/lms.elevateforhumanity.org/api/notifications/preferences due to access control checks.', stack: '', time: 5000 };
  const good = { url, status: 200, time: 4500 };
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [good])).toBe(true);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ ...good, status: 403 }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ ...good, time: 0 }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ ...good, url: url + '/other' }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'chromium', [good])).toBe(false);
});

// Same-origin alone is not independent proof that a request succeeded. A
// blocked/redirected response can still be reported as an access-control error.
it('never waives a same-origin WebKit failure without matching evidence', () => {
  const app = 'https://lms.elevateforhumanity.org';
  const url = app + '/api/notifications/preferences';
  const reported = {
    message: '/lms.elevateforhumanity.org/api/notifications/preferences due to access control checks.',
    stack: '',
    time: 5000,
  };
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit')).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ url, status: 403, time: 4900 }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ url, status: 200, time: 0 }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ url: url + '/other', status: 200, time: 4900 }])).toBe(false);
  expect(isConfirmedWebKitCancellation(reported, [], 'webkit', [{ url, status: 200, time: 4900 }])).toBe(true);
  expect(isConfirmedWebKitCancellation(reported, [{ url, errorText: 'Load request cancelled', time: 5001 }], 'webkit')).toBe(true);
  expect(isConfirmedWebKitCancellation(reported, [], 'chromium', [{ url, status: 200, time: 4900 }])).toBe(false);
});

// The notification-preferences endpoint is a recurring poller; waiting for it to
// settle would deadlock. Only one-shot reads may be waited on.
it('waits only on settling one-shot reads, never the notification poller', () => {
  const auth = 'https://cuxzzpsyufcewtmicszk.supabase.co';
  const app = 'https://lms.elevateforhumanity.org';
  expect(isSettlingClientRead(auth + '/auth/v1/user', 'GET', auth, app)).toBe(true);
  expect(isSettlingClientRead(auth + '/rest/v1/notifications', 'GET', auth, app)).toBe(true);
  expect(isSettlingClientRead(app + '/api/notifications/preferences', 'GET', auth, app)).toBe(false);
  expect(isTrackedClientRead(app + '/api/notifications/preferences', 'GET', auth, app)).toBe(true);
});

// Reproduced from release run 47621744210 (marketing-acceptance, iPhone
// WebKit): the employer session's CommunicationTodos notifications reads
// returned HTTP 200 throughout, but reads interrupted by navigation were
// reported as access-control page errors. That read's URL can never match a
// completed request exactly: actionableNoticeFilter() embeds a per-request
// `created_at.gte.<now - 2h>` cutoff, so every read has a unique URL. Only the
// cutoff value may differ between the errored read and its evidence.
const notifUrl = (cutoff: string, userId = '96385c0c-6a5d-4e30-be52-25331c4ed8cb') =>
  'https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1/notifications' +
  '?select=id%2Ctitle%2Cmessage%2Caction_url%2Caction_label%2Ccreated_at%2Cidempotency_key%2Cmetadata' +
  `&user_id=eq.${userId}&read=eq.false` +
  `&or=%28idempotency_key.is.null%2Cidempotency_key.not.like.theory%3A%25%2Ccreated_at.gte.${cutoff}%29` +
  '&type=in.%28message%2Cannouncement%2Creminder%29&order=created_at.desc&limit=50';
const notifError = {
  message: `/${notifUrl('2026-12-06T05%3A58%3A53.691Z').replace('https://', '')} due to access control checks.`,
  stack: `Fetch API cannot load ${notifUrl('2026-12-06T05%3A58%3A53.691Z')} due to access control checks.`,
  time: 10000,
};
it('recognizes a WebKit abort of the notifications read when the same query completed with a different per-request cutoff', () => {
  const completed = { url: notifUrl('2026-12-06T05%3A58%3A54.202Z'), status: 200, time: 10507 };
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [completed])).toBe(true);
  const cancelled = { url: notifUrl('2026-12-06T05%3A58%3A53.700Z'), errorText: 'Load request cancelled', time: 10050 };
  expect(isConfirmedWebKitCancellation(notifError, [cancelled], 'webkit')).toBe(true);
});
it('keeps the notifications abort a failure without same-query success evidence', () => {
  // No completions at all: a genuine access failure looks exactly like this.
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [])).toBe(false);
  // A 403 completion is not proof the read worked.
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [
    { url: notifUrl('2026-12-06T05%3A58%3A54.202Z'), status: 403, time: 10507 },
  ])).toBe(false);
  // A success outside the evidence window is stale.
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [
    { url: notifUrl('2026-12-06T05%3A58%3A54.202Z'), status: 200, time: 20000 },
  ])).toBe(false);
  // A success for a different user's notifications proves nothing.
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [
    { url: notifUrl('2026-12-06T05%3A58%3A54.202Z', '11111111-2222-3333-4444-555555555555'), status: 200, time: 10507 },
  ])).toBe(false);
  // Only the cutoff may differ; any other parameter change breaks the match.
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [
    { url: notifUrl('2026-12-06T05%3A58%3A54.202Z').replace('limit=50', 'limit=10'), status: 200, time: 10507 },
  ])).toBe(false);
  expect(isConfirmedWebKitCancellation(notifError, [], 'chromium', [
    { url: notifUrl('2026-12-06T05%3A58%3A54.202Z'), status: 200, time: 10507 },
  ])).toBe(false);
});

it('preserves a failed notification read even when another cutoff succeeded nearby', () => {
  const failedUrl = notifUrl('2026-12-06T05%3A58%3A53.691Z');
  const otherUrl = notifUrl('2026-12-06T05%3A58%3A54.202Z');
  const success = { url: otherUrl, status: 200, time: 10507 };
  const failure = { url: failedUrl, status: 403, time: 10010 };
  const cancellation = { url: otherUrl, errorText: 'Load request cancelled', time: 10050 };
  expect(isConfirmedWebKitCancellation(notifError, [cancellation], 'webkit', [failure, success])).toBe(false);
  const transportFailure = { url: failedUrl, errorText: 'Connection lost', time: 10010 };
  expect(isConfirmedWebKitCancellation(notifError, [transportFailure], 'webkit', [success])).toBe(false);
});

it('keeps cutoff values distinct outside the notifications filter', () => {
  for (const transform of [
    (url: string) => url.replace('/rest/v1/notifications?', '/api/notifications/preferences?'),
    (url: string) => url.replace('&or=', '&other='),
  ]) {
    const failedUrl = transform(notifUrl('2026-12-06T05%3A58%3A53.691Z'));
    const error = { message: `Fetch API cannot load ${failedUrl} due to access control checks.`, time: 10000 };
    const success = { url: transform(notifUrl('2026-12-06T05%3A58%3A54.202Z')), status: 200, time: 10507 };
    expect(isConfirmedWebKitCancellation(error, [], 'webkit', [success])).toBe(false);
  }
});
