/**
 * Playwright global setup — warms each application's dev server before tests.
 *
 * Each test opens a fresh browser context, which triggers a cold compile on a
 * Next dev server. Warming one route per app (and the main Admin routes when
 * admin credentials are available) keeps first assertions from timing out.
 *
 * Origins come from the projects in this run, so a run limited to one app (or
 * pointed at a deployed environment) never touches the other servers.
 *
 * Warming is also the harness's first line of defence against the dev
 * servers' heap-threshold restarts (playwright.config.ts, DEV_SERVER_HEAP_MB):
 * the heap grows as routes compile on demand, and a restart lands whenever
 * the accumulated growth crosses 80% of the ceiling — historically late in
 * a shard, inside a test (run 47610241242: the LMS server restarted 7s into
 * student-portal's dashboard attempt and the relaunched server served the
 * retry). Compiling the shard's route set here, before any test clock is
 * running, moves that growth — and any restart it triggers — into setup,
 * where a dropped warm-up request is a warning, not a failed test. The
 * authenticated LMS surfaces are therefore warmed per provisioned role,
 * mirroring the Admin warm-up, and Marketing's heaviest public routes are
 * fetched warm as well.
 */
import { chromium, type FullConfig, type Page } from '@playwright/test';
import { E2E_APPS, type E2EApp } from './helpers/app-origins';
import { provisionedIdentity } from './helpers/qa-identity';

// '/studio/courses' is the heaviest Admin graph (UnifiedCourseBuilder +
// Ellie chat + preview panels) and Admin has the lowest dev heap ceiling
// (playwright.config.ts: 4096 MB, restart at ~3.3 GiB). Leaving it cold
// meant its compile — and any memory-threshold restart it triggers —
// landed inside the shard-4 portal/course-builder tests instead of here,
// where a dropped warm-up request is only a warning.
const ADMIN_ROUTES = [
  '/dashboard',
  '/applications',
  '/programs',
  '/analytics',
  '/users',
  '/settings',
  '/studio/courses',
];

// Public Marketing routes the public-site shard compiles first and most
// often; fetched (no session needed) so their compiles land in setup.
const MARKETING_WARM_ROUTES = [
  '/',
  '/programs',
  '/programs/bookkeeping',
  '/programs/barber-apprenticeship/apply',
  '/apply',
  '/apply/student/interview?intent=inquiry',
];

// Authenticated LMS surfaces per role, warmed with the run's provisioned
// identity for that role (see helpers/qa-identity.ts). These are the route
// families the LMS shard's authenticated specs exercise.
const LMS_ROLE_WARMUPS: Array<{
  label: string;
  envPairs: Array<[string, string]>;
  routes: string[];
}> = [
  {
    label: 'learner',
    envPairs: [
      ['TEST_STUDENT_EMAIL', 'TEST_STUDENT_PASSWORD'],
      ['E2E_LEARNER_EMAIL', 'E2E_LEARNER_PASSWORD'],
    ],
    routes: ['/lms', '/lms/dashboard', '/lms/career'],
  },
  {
    label: 'employer',
    envPairs: [['E2E_EMPLOYER_EMAIL', 'E2E_EMPLOYER_PASSWORD']],
    routes: ['/employer/dashboard', '/employer/setup'],
  },
  {
    label: 'program holder',
    envPairs: [
      ['TEST_PROGRAM_HOLDER_EMAIL', 'TEST_PROGRAM_HOLDER_PASSWORD'],
      ['E2E_PROGRAM_HOLDER_EMAIL', 'E2E_PROGRAM_HOLDER_PASSWORD'],
    ],
    routes: ['/program-holder', '/program-holder/students', '/program-holder/reports'],
  },
  {
    // The WorkOne journey spec (workone-journey.spec.ts) exercises the
    // workforce route family with the case-manager identity; warm those
    // compiles here so the shard's first navigator navigation is not the
    // cold one.
    label: 'case manager',
    envPairs: [['E2E_CASE_MANAGER_EMAIL', 'E2E_CASE_MANAGER_PASSWORD']],
    routes: ['/workforce', '/workforce/dashboard', '/workforce/participants'],
  },
];

function firstProvisionedIdentity(
  envPairs: Array<[string, string]>,
): { email: string; password: string } | null {
  for (const [emailKey, passwordKey] of envPairs) {
    const identity = provisionedIdentity(process.env[emailKey], process.env[passwordKey]);
    if (identity) return identity;
  }
  return null;
}

async function loginAndWarm(
  page: Page,
  origin: string,
  label: string,
  email: string,
  password: string,
  routes: string[],
) {
  await page.goto(`${origin}/login`, { timeout: 60_000 });
  await page.waitForSelector('input[type="email"]', { timeout: 30_000 });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 });
  process.stdout.write(`[global-setup] ${label} login landed at: ${page.url()}\n`);

  for (const route of routes) {
    process.stdout.write(`[global-setup] warming ${label} ${route}...\n`);
    await page.goto(`${origin}${route}`, { timeout: 120_000 }).catch(() => {});
    await page.waitForSelector('h1, h2, nav, main', { timeout: 45_000 }).catch(() => {});
  }
}

async function warmLms(origin: string) {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    // Serialize the role warm-ups: running three authenticated contexts
    // concurrently compiles three LMS route families at once in one dev
    // process, spiking its heap toward the restart threshold before any
    // test runs (and competing with the marketing/admin servers for the
    // runner's 16 GiB). Peak memory, not setup wall-clock, is the scarce
    // resource in the shard.
    for (const warmup of LMS_ROLE_WARMUPS) {
      const identity = firstProvisionedIdentity(warmup.envPairs);
      if (!identity) {
        console.warn(`[global-setup] no provisioned ${warmup.label} identity — skipping its LMS warm-up`);
        continue;
      }
      try {
        const page = await (await browser.newContext()).newPage();
        await loginAndWarm(page, origin, warmup.label, identity.email, identity.password, warmup.routes);
      } catch (error) {
        // Warm-up is an optimisation; specs report real authentication failures.
        console.warn(
          `[global-setup] ${warmup.label} warm-up failed: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  } finally {
    await browser.close();
  }
}

async function warmMarketing(origin: string) {
  // Warm serially: five parallel fetches compile five marketing route
  // families concurrently in one dev process, spiking heap/CPU at the
  // exact moment the other two servers are also starting. Serial
  // compiles retain the same routes with a far lower peak.
  for (const route of MARKETING_WARM_ROUTES) {
    try {
      await fetch(`${origin}${route}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(180_000),
      });
      process.stdout.write(`[global-setup] warmed marketing ${route}\n`);
    } catch {
      console.warn(`[global-setup] marketing warm-up request failed for ${route} — continuing`);
    }
  }
}

function originsInRun(config: FullConfig): Map<E2EApp, string> {
  const origins = new Map<E2EApp, string>();
  for (const project of config.projects) {
    const app = project.metadata?.app as E2EApp | undefined;
    const baseURL = project.use?.baseURL;
    if (app && baseURL && !origins.has(app)) origins.set(app, baseURL);
  }
  return origins;
}

async function reachable(url: string): Promise<boolean> {
  try {
    // Playwright's webServer already waits up to 300s for readiness; this
    // pre-check only decides whether warm-up is worth attempting, so a
    // 30s bound keeps a hung server from stalling setup for 180s per app.
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    return response.status < 500;
  } catch {
    return false;
  }
}

function isLocal(origin: string): boolean {
  const { hostname } = new URL(origin);
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

async function warmAdmin(origin: string) {
  const identity = provisionedIdentity(process.env.TEST_ADMIN_EMAIL, process.env.TEST_ADMIN_PASSWORD);
  if (!identity) {
    console.warn('[global-setup] TEST_ADMIN_EMAIL/PASSWORD not set — skipping authenticated Admin warm-up');
    return;
  }

  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await (await browser.newContext()).newPage();
    await loginAndWarm(page, origin, 'admin', identity.email, identity.password, ADMIN_ROUTES);
  } catch (error) {
    // Warm-up is an optimisation; specs report real authentication failures.
    console.warn(`[global-setup] admin warm-up failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(config: FullConfig) {
  for (const [app, origin] of originsInRun(config)) {
    if (!isLocal(origin)) continue; // Deployed environments are already compiled.
    const url = `${origin}${E2E_APPS[app].readyPath}`;
    if (!(await reachable(url))) {
      console.warn(`[global-setup] ${app} is not reachable at ${origin} — skipping its warm-up`);
      continue;
    }
    process.stdout.write(`[global-setup] ${app} ready at ${origin}\n`);
    if (app === 'admin') await warmAdmin(origin);
    if (app === 'lms') await warmLms(origin);
    if (app === 'marketing') await warmMarketing(origin);
  }
}
