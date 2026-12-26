import path from 'node:path';
import { defineConfig, devices, type PlaywrightTestConfig, type Project } from '@playwright/test';
import {
  E2E_APPS,
  appOrigin,
  selectedApps,
  usesLocalDevServer,
  type E2EApp,
} from './tests/e2e/helpers/app-origins';

/**
 * Monorepo browser E2E.
 *
 * Every spec belongs to exactly one application. Each device project (e.g.
 * `desktop-chrome`) is emitted once per application with that application's
 * origin as `baseURL`, so `--project=desktop-chrome` runs Marketing, Admin and
 * LMS specs against the right server. Project names are deliberately shared
 * across apps so existing `--project=<device>` invocations keep working.
 *
 * Local ports: marketing :3000, admin :3001, lms :3002. Override an origin with
 * PLAYWRIGHT_MARKETING_URL / PLAYWRIGHT_ADMIN_URL / PLAYWRIGHT_LMS_URL, or all
 * of them with PLAYWRIGHT_BASE_URL. Limit a run with PLAYWRIGHT_APPS=admin,lms.
 */
const SPECS: Record<E2EApp, string[]> = {
  marketing: [
    'accessibility.spec.ts',
    'application-flow.spec.ts',
    'canonical-application-flow.spec.ts',
    'complete-platform.spec.ts',
    'config-leaks.spec.ts',
    'critical-flows.spec.ts',
    'critical-user-journeys.spec.ts',
    'design-audit-public-pages.spec.ts',
    'enrollment-flow.spec.ts',
    'full-enrollment-journey.spec.ts',
    'home-config-leaks.spec.ts',
    'homepage-mobile-curation.spec.ts',
    'homepage-responsive.spec.ts',
    'hvac-hero-playback.spec.ts',
    'platform-design-repair.spec.ts',
    'program-e2e-flows.spec.ts',
    'program-holder-apply.spec.ts',
    'public-site.spec.ts',
  ],
  admin: [
    'admin-portal-proof.spec.ts',
    'admin-portal.spec.ts',
    'course-builder.spec.ts',
    'lizzy-container.spec.ts',
  ],
  lms: [
    'employer-onboarding.spec.ts',
    'enrollment-lifecycle.spec.ts',
    'hvac-live-lesson-playback.spec.ts',
    'jordan-magic-link.spec.ts',
    'portal-responsive-design.spec.ts',
    'program-holder-unauth-redirect.spec.ts',
    'program-holder.spec.ts',
    'registered-apprenticeship-authenticated.spec.ts',
    'student-career-resume.spec.ts',
    'student-login-flow.spec.ts',
    'student-portal.spec.ts',
    'workone-journey.spec.ts',
  ],
};

// This production-only authenticated fixture requires two GitHub-provisioned shops.
// Never include it in general browser suites without its isolated QA lifecycle.
if (process.env.QA_BOOKKEEPING_ACCEPTANCE === '1') {
  SPECS.lms.push('bookkeeping-workbook-persistence.spec.ts');
}

// Session-refresh acceptance uses the same production-disposable QA
// lifecycle as the bookkeeping spec (expired-token session surgery
// against the deployed LMS). Never include it in general browser suites.
if (process.env.QA_SESSION_REFRESH_ACCEPTANCE === '1') {
  SPECS.lms.push('session-refresh-acceptance.spec.ts');
}

if (process.env.QA_CROSS_SHOP_ACCEPTANCE === '1') {
  SPECS.lms.push('host-shop-cross-shop-production.spec.ts');
}

// Nightly per-role synthetic acceptance (application-snags slice 3). It
// creates and deletes disposable @qa.invalid subjects across all three
// apps, so it runs only from its own workflow, never in PR shards.
if (process.env.QA_APPLICATION_SNAGS_ACCEPTANCE === '1') {
  SPECS.marketing.push('application-snags-synthetic.spec.ts');
}

// The isolated QA database currently contains only the HVAC orientation
// fixture. Full-course acceptance requires the actual 17 lessons, four quizzes
// and authenticated progress schema, plus the disposable learner lifecycle.
// The trusted LMS deployment acceptance step opts in and requires an exact SHA.
if (process.env.QA_HVAC_SIMULATION_ACCEPTANCE === '1') {
  SPECS.lms.push('hvac-course-simulation.spec.ts');
}

// Production acceptance specs with hard-coded production origins. They run only
// when a workflow explicitly targets a deployed environment.
const LIVE_ONLY_SPECS = ['public-runtime-acceptance.spec.ts'];
const targetsDeployedEnvironment = /^https:\/\//.test(process.env.PLAYWRIGHT_BASE_URL?.trim() ?? '');
if (targetsDeployedEnvironment) SPECS.marketing.push(...LIVE_ONLY_SPECS);

// --disable-dev-shm-usage: the workflow container caps /dev/shm at 1g
// (--shm-size=1g); when three dev servers squeeze RAM, Chrome renderers
// that exhaust shm crash as chrome-error / "Target closed" instead of
// failing an assertion. Back shared memory with /tmp in CI instead.
const launchOptions = {
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
};

const DEVICES: Project[] = [
  {
    name: 'desktop-chrome',
    use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions },
  },
  {
    name: 'laptop-chrome',
    use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 }, launchOptions },
  },
  {
    name: 'tablet-chrome',
    use: { ...devices['iPad Pro 11'], browserName: 'chromium', launchOptions },
  },
  {
    name: 'iphone-webkit',
    use: { ...devices['iPhone 13'], browserName: 'webkit' },
  },
  {
    name: 'android-chrome',
    use: { ...devices['Pixel 7'], browserName: 'chromium', launchOptions },
  },
];

const apps = selectedApps();

const projects: Project[] = apps.flatMap((app) =>
  DEVICES.map((device) => ({
    ...device,
    testMatch: SPECS[app].map((spec) => `**/${spec}`),
    metadata: { app },
    use: { ...device.use, baseURL: appOrigin(app) },
  })),
);

// Specs that also call a peer app's local origin (cross-app redirects/APIs).
const PEER_APPS: Record<string, E2EApp[]> = {
  'complete-platform.spec.ts': ['lms'],
  'program-e2e-flows.spec.ts': ['lms'],
  'portal-responsive-design.spec.ts': ['admin', 'marketing'],
  'program-holder.spec.ts': ['marketing'],
  'registered-apprenticeship-authenticated.spec.ts': ['admin'],
  'workone-journey.spec.ts': ['admin', 'marketing'],
  'student-login-flow.spec.ts': ['marketing'],
  'student-portal.spec.ts': ['marketing'],
  'jordan-magic-link.spec.ts': ['marketing'],
  'application-snags-synthetic.spec.ts': ['admin', 'lms'],
};

// CLI file filters (e.g. `playwright test tests/e2e/admin-portal.spec.ts`) only
// need the servers that own those specs. Projects must not depend on argv —
// workers re-load this config with different arguments — but webServer is
// evaluated in the runner process only.
function appsRequestedByCli(): Set<E2EApp> {
  const args = process.argv.slice(2);
  // A test list can name cases across all apps. Its path is an option value,
  // never a positional spec that narrows which local dev servers must start.
  const fileFilters = args
    .filter((_, index) => args[index - 1] !== '--test-list' && args[index - 1] !== '--test-list-invert')
    .filter((arg) => !arg.startsWith('-') && /\.spec(\.ts)?$|\/|\\/.test(arg))
    .map((arg) => path.basename(arg).replace(/:\d+(:\d+)?$/, ''));
  if (!fileFilters.length) return new Set(apps);
  const matches = (spec: string) => fileFilters.some((filter) => spec.includes(filter));
  const needed = new Set<E2EApp>(apps.filter((app) => SPECS[app].some(matches)));
  for (const [spec, peers] of Object.entries(PEER_APPS)) {
    if (matches(spec)) peers.forEach((peer) => needed.add(peer));
  }
  return new Set(apps.filter((app) => needed.has(app)));
}

const crossAppEnv = {
  NEXT_PUBLIC_SITE_URL: appOrigin('marketing'),
  NEXT_PUBLIC_MARKETING_URL: appOrigin('marketing'),
  NEXT_PUBLIC_ADMIN_URL: appOrigin('admin'),
  NEXT_PUBLIC_LMS_URL: appOrigin('lms'),
  NEXT_PUBLIC_APP_URL: appOrigin('lms'),
  ELEVATE_PLAYWRIGHT_DEV: '1',
  NEXT_TELEMETRY_DISABLED: '1',
};

const requested = appsRequestedByCli();

// Dev-server heap limits, per app. In dev only, after every request Next
// checks `used_heap_size > 0.8 * heap_size_limit` and, once crossed, logs
// "Server is approaching the used memory threshold, restarting..." and exits
// with code 77; the `next dev` CLI restarts it, dropping every in-flight
// request (ECONNRESET). Run 45254389225: that restart landed on the link test
// late in shard 3/4, failing 19 links on Retry #2 (23 on the attempt before),
// mostly different routes each time, no 404/500 anywhere.
//   - Lowering a limit makes its restart EARLIER (80% of a smaller
//     limit). Admin at 4096 restarted twice in shard 4/4 on 2026-12-17
//     (once fatally, socket hang up on the Studio status GET), so Admin
//     is back at main's 6144; the restart-survival retries in the specs
//     are the second line, not a reason to restart sooner.
//   - Marketing compiles the most routes in the public-site shard and is the
//     server observed restarting, so it gets the largest limit. But the
//     ceiling must stay low enough that Next's clean exit-77 restart fires
//     BEFORE the kernel OOM-killer does: an OOM-killed dev server does not
//     relaunch, Playwright's webServer is dead for the rest of the shard,
//     and every later test fails on a refused connection until the
//     12-failure cap stops the shard. This repo is public, so
//     ubuntu-24.04 is 4 vCPU / 16 GiB; three dev servers, Chrome and the
//     Playwright runner share it. PR #3376's 12288/8192/8192 ceilings put
//     the restart thresholds at ~9.8/6.6/6.6 GiB (sum ~22.9 GiB > RAM):
//     marketing alone could grow past what the runner can hold alongside
//     the other two servers' retained heaps and Chrome, so the clean
//     restart might never get to fire. The values below keep thresholds
//     at ~6.6/4.9/4.9 GiB (workers=1 means only one server compiles at a
//     time, and retained heap is not RSS), leaving room for Chrome +
//     runner + OS while not restarting Admin mid-shard by design.
//   - The limit is a ceiling, not an allocation: the test-side fix (the link
//     check in tests/e2e/public-site.spec.ts waits out a restart and retries
//     only the failed links) is what makes a restart survivable; this limit
//     only makes one less likely. Bounding retained compilations
//     (apps/marketing/next.config.mjs dev cache, onDemandEntries) is what
//     slows the growth itself.
const DEV_SERVER_HEAP_MB: Record<E2EApp, number> = {
  marketing: 8192,
  admin: 6144,
  lms: 6144,
};

// Serve mode for the local servers Playwright starts.
//   dev (default): `next dev` per app — fast local iteration.
//   production (CI PR gate, E2E_SERVE_MODE=production): the production
//   build, served by each app's own production entry (`node server.js` —
//   the same entry the Cloud Run containers run). The dev server is the
//   flake source this mode removes: in dev, Next retains every compiled
//   route in heap and, past 80% of the heap limit, logs "Server is
//   approaching the used memory threshold, restarting..." and exits,
//   dropping in-flight requests (ECONNRESET) mid-shard — run 51458035234
//   shard 3/4 and the 57c0d4d0 final-head run both died on that exact
//   signature in code paths the change under test never touched. A
//   production build has no on-demand compilation and no self-restart,
//   so a long shard cannot lose its server. The CI jobs that set this
//   build the apps first (see e2e-desktop-chrome.yml); the data target
//   is unchanged — still the isolated QA Supabase project via env.
const PRODUCTION_SERVE = process.env.E2E_SERVE_MODE === 'production';

const webServer: PlaywrightTestConfig['webServer'] = apps
  .filter((app) => usesLocalDevServer(app) && requested.has(app))
  .map((app) => ({
    // Prefix Next.js stderr with the app name so RSC aborts and ECONNRESET
    // are attributable to Marketing, Admin, or LMS instead of [WebServer].
    name: `next-${app}`,
    // dev: run the workspace's own dev script (and predev asset sync) on
    // its port. production: run the app's production entry from its own
    // directory (the container layout), serving the workflow's build.
    ...(PRODUCTION_SERVE
      ? app === 'lms'
        ? // LMS exception (Dec 24, 2026): the hand-written apps/lms/server.js
          // hangs server-action redirect responses — the employer profile
          // save's database write lands but the redirect response never
          // returns, deterministically, while the same action completes in
          // ~0.8s under Next's production server (CI lane evidence). The
          // Cloud Run image likewise boots Next's generated standalone
          // server, not the hand-written wrapper. Serve the workspace's
          // own start script (next start) so production mode tests the
          // server production actually runs.
          { command: `pnpm --filter ${E2E_APPS[app].workspace} start --port ${E2E_APPS[app].port}`, cwd: '.' }
        : { command: 'node server.js', cwd: `apps/${app}` }
      : {
          command: `pnpm --filter ${E2E_APPS[app].workspace} dev --port ${E2E_APPS[app].port}`,
        }),
    url: `${appOrigin(app)}${E2E_APPS[app].readyPath}`,
    env: {
      ...crossAppEnv,
      // The apps' server.js entries select dev vs production from
      // NODE_ENV; without this the "production" serve would boot Next
      // in dev mode against the build output.
      ...(PRODUCTION_SERVE ? { NODE_ENV: 'production' } : {}),
      PORT: String(E2E_APPS[app].port),
      // The runner container exports its own HOSTNAME, which resolves to a
      // container-interface address rather than localhost. Both custom
      // production launchers (Marketing/Admin) inherit it unless overridden.
      // Match the Cloud Run images' explicit bind so localhost is reachable.
      HOSTNAME: '0.0.0.0',
      NODE_OPTIONS: `--max-old-space-size=${DEV_SERVER_HEAP_MB[app]}`,
      // timedFetch (lib/supabase/timed-fetch.ts) defaults are production
      // request-time budgets: a 2.5s hard abort per Data API read and a
      // single attempt, so one slow read fails fast instead of holding a
      // production page open. In E2E the dev servers share a 4-vCPU runner
      // with two other dev servers and Chrome and read from a remote QA
      // Supabase project, so reads under compile load routinely exceed
      // 2.5s; every abort also feeds the shared supabase read circuit
      // breaker (5 failures opens it for 15s), and the cascade surfaces
      // as fatal page errors — requireRole's ROLE_LOOKUP_UNAVAILABLE and
      // the program-holder workspace's "could not load: AbortError"
      // throws, both of which land the browser on an error boundary
      // (run 50302612861, shards 3/4 and 4/4). Use the module's own
      // documented env overrides for the servers under test only, inside
      // its caps (60s / 5 attempts); production keeps the fail-fast
      // defaults because these variables are set nowhere else.
      SUPABASE_FETCH_TIMEOUT_MS: '15000',
      SUPABASE_READ_MAX_ATTEMPTS: '3',
    },
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    // Retain startup/address evidence if a server fails its bounded probe.
    stdout: 'pipe',
    stderr: 'pipe',
  }));

export default defineConfig({
  globalSetup: './tests/e2e/global-setup.ts',
  testDir: './tests/e2e',
  // Browser E2E only. Node/DB integration tests run via dedicated scripts.
  testIgnore: ['**/unit/**', '**/helpers/**', '**/live-smoke.spec.ts'],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // CI runs get no retries: a retry that turns a first-attempt failure into
  // a pass reports the test as "flaky" and the shard still succeeds, which
  // masked every shard flake in the Dec 5–12 audit window (34 classified
  // occurrences, all in green runs). The flakes behind that masking are
  // fixed (flake audit Phases 2–3, branch fix/flake-audit-20261212), so a
  // first-attempt failure in CI is now a failure — visible in the job
  // result and in the shard JSON stats as `unexpected`, never absorbed
  // into `flaky`. Local runs keep one retry for developer convenience.
  retries: process.env.CI ? 0 : 1,
  // A broken shared service otherwise repeats hundreds of failures until
  // GitHub cancels the 120-minute job. Fail with an explicit nonzero verdict
  // after a bounded failure sample; never mark unexecuted tests as passed.
  maxFailures: process.env.CI ? 12 : undefined,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'html',
  timeout: 60000,
  use: {
    // With CI retries at 0 there is no first retry to trigger a trace, so
    // CI retains traces on failure instead; local runs keep on-first-retry.
    trace: process.env.CI ? 'retain-on-failure' : 'on-first-retry',
    screenshot: 'only-on-failure',
    navigationTimeout: 45000,
    actionTimeout: 30000,
  },
  projects,
  ...(webServer.length ? { webServer } : {}),
});

