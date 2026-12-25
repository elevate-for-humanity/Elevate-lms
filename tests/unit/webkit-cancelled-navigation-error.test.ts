import { expect, it } from 'vitest';
import { isConfirmedWebKitCancellation, isTrackedClientRead, isSettlingClientRead, isConfirmedCrossOriginPrefetchAbort, isPrefetchOrRscRequest } from '../e2e/helpers/browser-runtime-errors';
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

// Timestamped notification reads from release run 47621744210 must be
// correlated to their own request evidence. A successful adjacent poll does
// not prove that the reported request was allowed.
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
it('does not waive a notification access failure using evidence from a different cutoff', () => {
  const completed = { url: notifUrl('2026-12-06T05%3A58%3A54.202Z'), status: 200, time: 10507 };
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [completed])).toBe(false);
  const cancelled = { url: notifUrl('2026-12-06T05%3A58%3A53.700Z'), errorText: 'Load request cancelled', time: 10050 };
  expect(isConfirmedWebKitCancellation(notifError, [cancelled], 'webkit')).toBe(false);
  const exact = notifUrl('2026-12-06T05%3A58%3A53.691Z');
  expect(isConfirmedWebKitCancellation(notifError, [], 'webkit', [{ ...completed, url: exact }])).toBe(true);
  expect(isConfirmedWebKitCancellation(notifError, [{ ...cancelled, url: exact }], 'webkit')).toBe(true);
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

// Dec 24, 2026 production evidence: public pages carry same-origin <Link>s
// whose paths the portal router answers with a 307 to another subdomain.
// WebKit reports the CORS-blocked prefetch of such a link as an "access
// control checks" page error; clicking the link navigates normally.
const orientationTarget =
  'https://lms.elevateforhumanity.org/login?redirect=https%3A%2F%2Fwww.elevateforhumanity.org%2Fonboarding%2Flearner%2Forientation';
const orientationError = {
  message: `/${orientationTarget.replace('https://', '')} due to access control checks.`,
  stack: '',
  time: 5000,
};
const orientationRedirect = {
  url: 'https://www.elevateforhumanity.org/onboarding/learner/orientation',
  redirectUrl: orientationTarget,
  status: 307,
  prefetch: true,
  time: 4900,
};
it('recognizes a WebKit error backed by the exact cross-origin prefetch redirect', () => {
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [orientationRedirect], 'webkit')).toBe(true);
  // The store case: the redirect target carries a query with a literal '+'.
  const storeError = {
    message: '/www.elevateforhumanity.org/contact?subject=AI+Team+Orchestrator+Enterprise due to access control checks.',
    stack: '',
    time: 5000,
  };
  const storeRedirect = {
    url: 'https://store.elevateforhumanity.org/contact?subject=AI+Team+Orchestrator+Enterprise',
    redirectUrl: 'https://www.elevateforhumanity.org/contact?subject=AI+Team+Orchestrator+Enterprise',
    status: 307,
    prefetch: true,
    time: 4800,
  };
  expect(isConfirmedCrossOriginPrefetchAbort(storeError, [storeRedirect], 'webkit')).toBe(true);
});
it('keeps cross-origin prefetch errors as failures without the full evidence standard', () => {
  // No redirect observed at all.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit')).toBe(false);
  // The redirecting request was an unmarked application fetch, not a prefetch/RSC load.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [{ ...orientationRedirect, prefetch: false }], 'webkit')).toBe(false);
  // Same-origin redirect: not the cross-subdomain artifact.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [{
    ...orientationRedirect,
    redirectUrl: 'https://www.elevateforhumanity.org/login?redirect=https%3A%2F%2Fwww.elevateforhumanity.org%2Fonboarding%2Flearner%2Forientation',
  }], 'webkit')).toBe(false);
  // A redirect to a different URL proves nothing about this error.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [{
    ...orientationRedirect,
    redirectUrl: orientationTarget + '&other=1',
  }], 'webkit')).toBe(false);
  // Stale redirect evidence outside the correlation window.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [{ ...orientationRedirect, time: 0 }], 'webkit')).toBe(false);
  // Other browsers never use this excuse.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [orientationRedirect], 'chromium')).toBe(false);
  // A JavaScript exception is not an access-control report.
  const jsError = { message: 'TypeError: undefined is not an object', stack: '', time: 5000 };
  expect(isConfirmedCrossOriginPrefetchAbort(jsError, [orientationRedirect], 'webkit')).toBe(false);
});
// Playwright's WebKit exposes neither the redirect response nor the chain
// for a CORS-blocked prefetch (verified live, Dec 24, 2026): the observables
// are the prefetch request failing with a preflight error and the page error
// naming the target. The classifier pairs those two records instead.
const orientationPrefetchFailure = {
  url: 'https://www.elevateforhumanity.org/onboarding/learner/orientation?_rsc=1p-R_iEY6bj0jY31',
  errorText: 'Preflight response is not successful. Status code: 400',
  prefetch: true,
  time: 5100,
};
it('recognizes a WebKit error backed by the failed prefetch that caused it', () => {
  // Login hand-off: the target's redirect parameter is the source URL.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit', [orientationPrefetchFailure])).toBe(true);
  // Subdomain hand-off: same path and query on a different origin.
  const complianceError = {
    message: '/store.elevateforhumanity.org/store/compliance due to access control checks.',
    stack: '',
    time: 5000,
  };
  const complianceFailure = {
    url: 'https://www.elevateforhumanity.org/store/compliance?_rsc=xyz',
    errorText: 'Preflight response is not successful. Status code: 400',
    prefetch: true,
    time: 5050,
  };
  expect(isConfirmedCrossOriginPrefetchAbort(complianceError, [], 'webkit', [complianceFailure])).toBe(true);
  // The store contact link, exactly as observed live: the request URL
  // encodes spaces as %20 while the error message carries '+'.
  const storeContactError = {
    message: '/www.elevateforhumanity.org/contact?subject=AI+Team+Orchestrator+Enterprise due to access control checks.',
    stack: '',
    time: 5000,
  };
  const storeContactFailure = {
    url: 'https://store.elevateforhumanity.org/contact?subject=AI%20Team%20Orchestrator%20Enterprise&_rsc=xyz',
    errorText: 'Preflight response is not successful. Status code: 400',
    prefetch: true,
    time: 5050,
  };
  expect(isConfirmedCrossOriginPrefetchAbort(storeContactError, [], 'webkit', [storeContactFailure])).toBe(true);
  // A different subject value is a different query and must not pair.
  expect(isConfirmedCrossOriginPrefetchAbort(storeContactError, [], 'webkit', [{
    ...storeContactFailure,
    url: 'https://store.elevateforhumanity.org/contact?subject=Other%20Product&_rsc=xyz',
  }])).toBe(false);
});
it('keeps prefetch errors as failures when the failed-request pairing is incomplete', () => {
  // The failed request was an unmarked application fetch.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit', [{ ...orientationPrefetchFailure, prefetch: false }])).toBe(false);
  // The failure signature is not WebKit's blocked cross-origin follow.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit', [{ ...orientationPrefetchFailure, errorText: 'Load request cancelled' }])).toBe(false);
  // A prefetch of a different path failed nearby.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit', [{ ...orientationPrefetchFailure, url: 'https://www.elevateforhumanity.org/programs?_rsc=xyz' }])).toBe(false);
  // The redirect parameter names a different source than the failed request.
  const otherError = {
    message: '/lms.elevateforhumanity.org/login?redirect=https%3A%2F%2Fwww.elevateforhumanity.org%2Fprograms due to access control checks.',
    stack: '',
    time: 5000,
  };
  expect(isConfirmedCrossOriginPrefetchAbort(otherError, [], 'webkit', [orientationPrefetchFailure])).toBe(false);
  // Stale pairing outside the correlation window.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'webkit', [{ ...orientationPrefetchFailure, time: 0 }])).toBe(false);
  // Other browsers never use this excuse.
  expect(isConfirmedCrossOriginPrefetchAbort(orientationError, [], 'chromium', [orientationPrefetchFailure])).toBe(false);
});

it('detects Next.js prefetch and RSC request markers', () => {
  expect(isPrefetchOrRscRequest({ 'next-router-prefetch': '1' })).toBe(true);
  expect(isPrefetchOrRscRequest({ rsc: '1' })).toBe(true);
  expect(isPrefetchOrRscRequest({ 'sec-purpose': 'prefetch;prerender' })).toBe(true);
  expect(isPrefetchOrRscRequest({})).toBe(false);
  expect(isPrefetchOrRscRequest({ 'content-type': 'application/json', accept: '*/*' })).toBe(false);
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
