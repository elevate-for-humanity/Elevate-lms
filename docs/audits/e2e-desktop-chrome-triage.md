# E2E desktop-chrome triage (monorepo Playwright topology)

Command: `pnpm exec playwright test --project=desktop-chrome` (also available as `pnpm test:e2e`,
gated on PRs to `main` by `.github/workflows/e2e-desktop-chrome.yml`).

## Topology

`playwright.config.ts` now expands every device project (`desktop-chrome`, `laptop-chrome`,
`tablet-chrome`, `iphone-webkit`, `android-chrome`) once per app. Each variant keeps the device
project name, so `--project=desktop-chrome` still selects all three apps.

| App       | Workspace            | Local origin            | Override env               | Specs                                       |
| --------- | -------------------- | ----------------------- | -------------------------- | ------------------------------------------- |
| Marketing | `@elevate/marketing` | `http://localhost:3000` | `PLAYWRIGHT_MARKETING_URL` | `SPECS.marketing` in `playwright.config.ts` |
| Admin     | `@elevate/admin`     | `http://localhost:3001` | `PLAYWRIGHT_ADMIN_URL`     | `SPECS.admin`                               |
| LMS       | `@elevate/lms`       | `http://localhost:3002` | `PLAYWRIGHT_LMS_URL`       | `SPECS.lms`                                 |

- `webServer` is an array: one `pnpm --filter <workspace> dev --port <port>` per selected app.
  It is skipped for an app whose origin is overridden (deployed run).
- `PLAYWRIGHT_APPS=marketing,lms` limits the run (and the servers started) to a subset of apps.
- `PLAYWRIGHT_BASE_URL` (legacy) still works for deployed smoke runs. Cross-app links resolve to the
  production peer hosts (`tests/e2e/helpers/app-origins.ts` → `peerOrigin()`).
- `tests/e2e/global-setup.ts` reads each project's `metadata.app`/`baseURL`. It only warms the
  apps in the run, only warms Admin routes on the Admin origin, and skips an app that is
  unreachable or deployed. It also skips authenticated Admin warm-up when `TEST_ADMIN_*` is unset.

## Dead files

- `tests/e2e/enrollment-flow.test.ts` was **not** a Playwright test. It was a standalone Supabase
  script (`createClient` + `console.log`, no `test()` calls), so renaming it would have produced
  an empty or broken spec. It was converted to `tests/e2e/enrollment-lifecycle.spec.ts`, which
  keeps the same lifecycle (user → profile → enrollment → completion → certificate → cleanup). The
  spec is gated on `E2E_DB_LIFECYCLE=1` plus `NEXT_PUBLIC_SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY`, because it writes records.
- `tests/e2e/public-navigation-audit.ts` exports `registerPublicNavigationAudit()` and is imported by
  `public-runtime-acceptance.spec.ts`. It is a helper, so it moved to `tests/e2e/helpers/`.

## Baseline run (local, no Supabase / no test credentials)

Environment: all three dev servers started by Playwright and reachable. `TEST_ADMIN_*`,
`TEST_STUDENT_*`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` were **unset**. Server logs recorded 219 `SUPABASE_CONFIGURATION_MISSING`
and 168 `SUPABASE_SERVICE_ROLE_KEY is not set` errors.

Result: **198 passed, 201 failed, 40 skipped (credential-gated `test.skip`), 41 did not run**
(serial describes after a failed step), 54.8 min.

The suite does **not** exit 0. Every failing spec is listed below with its category, root cause
and follow-up. No assertion was deleted or skipped.

### Fixed in this change

| Spec                                                                     | Category     | Root cause                                                                                                                                                                                                                                                                                                                                          | Fix                                                                                                                                                     |
| ------------------------------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| all Admin specs                                                          | (b) stale    | Ran against the Marketing origin, and used `/admin/*` paths. Admin middleware now serves the portal at the root (`/admin/dashboard` → `/dashboard`).                                                                                                                                                                                                | Admin project on :3001; paths moved to `/dashboard`, `/applications`, `/programs`, `/analytics`, `/users`, `/settings`, `/program-holder-applications`. |
| `admin-portal.spec.ts`                                                   | (b) stale    | Login used `input[name=email]`, but the login form only exposes `type=email/password`.                                                                                                                                                                                                                                                              | Selectors now use the input types, and the wait is for leaving `/login`.                                                                                |
| `lizzy-container.spec.ts`                                                | (b) stale    | Asserted `GitHub → Northflank`. `LizzyWorkspace.tsx` renders `GitHub → Google Cloud Run` (the current deploy authority).                                                                                                                                                                                                                            | Assertion updated.                                                                                                                                      |
| LMS / cross-app specs                                                    | (b) stale    | Hard-coded `localhost:3000` for LMS and portal URLs.                                                                                                                                                                                                                                                                                                | They use `appOrigin()` / `peerOrigin()`.                                                                                                                |
| `config-leaks.spec.ts`                                                   | (b) test bug | `PLATFORM_DEFAULTS` was referenced without an import (11 × `ReferenceError`). The intended raw-placeholder check was a template literal that interpolated to the org name, so it could never pass.                                                                                                                                                  | Now asserts against the literal string `${PLATFORM_DEFAULTS.orgName}`.                                                                                  |
| `config-leaks.spec.ts` (`/cna-`, `/hvac-`, `/cdl-training-indianapolis`) | (a) app bug  | The 13-line hub route wrappers (and `/barber-apprenticeship-indianapolis`) were deleted from the old root `app/` in `e852db5230`. They were never recreated in `apps/marketing`, although `data/seo/indianapolis-program-hubs.ts`, `IndianapolisProgramHubPage` and `lib/public-revalidate-paths.ts` still publish them, so the pages returned 404. | The four wrappers are restored under `apps/marketing/app/`.                                                                                             |
| `program-e2e-flows.spec.ts` (Beauty PARIS)                               | (b) stale    | `/programs/{cosmetology,esthetician,nail-technician}-apprenticeship/apply` is now a choice page (`BeautyApplicationChoice`, 2026-10-12), not a redirect.                                                                                                                                                                                            | The test clicks "Start Enrollment Application" and expects `/apply/student/interview?program=<slug>&intent=enrollment`.                                 |
| `playwright.config.ts`                                                   | (b) topology | Cross-app specs filtered on the CLI did not start the peer server, so marketing `/apprentice/*` redirects and LMS API calls got `ECONNREFUSED`.                                                                                                                                                                                                     | The `PEER_APPS` map starts the peer servers for those specs.                                                                                            |
| `program-e2e-flows.spec.ts`                                              | (b) stale    | Partner routes were consolidated in `e744efbf1d`: `cosmetology-partner-shop`, `barbershop-apprenticeship/thank-you` and `cosmetology-apprenticeship/{apply,thank-you}` became `/partners/host-shop/{apply,confirmation}`, and `/api/partners/*-host-shop/apply` became `/api/host-shop/apply`. The apprenticeship APIs live on LMS.                 | Routes repointed, `hours/approve` and `apprentice/program-slug` go to the LMS origin, and enroll checkout goes to `/api/programs/enroll/checkout`.      |
| `apps/admin/instrumentation.ts`                                          | (a) app bug  | Admin `/login` returned 500 locally. The Node-only instrumentation import was bundled for Edge (`Can't resolve 'crypto'`).                                                                                                                                                                                                                          | The literal `NEXT_RUNTIME === 'nodejs'` guard is now at the import.                                                                                     |

### Remaining failures

| Spec(s)                                                                                                                                                                                 | Fails         | Category                      | Root cause                                                                                                                                                                                                                                                                                                                                                                                                                  | Follow-up                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `accessibility`, `canonical-application-flow`, `application-flow`, `design-audit-public-pages`, `platform-design-repair`, `public-site`, `config-leaks` (status < 400 on program pages) | ~27           | (c) env                       | DB-backed public pages render `Program Page Error` / "Something went wrong" without Supabase, so `main`/`h1` is missing and `/` shows a server-side exception boundary.                                                                                                                                                                                                                                                     | [ELE-7](https://linear.app/elevateforhumanity/issue/ELE-7)                                                               |
| `admin-portal`, `admin-portal-proof`, `lizzy-container`                                                                                                                                 | 21            | (c) env                       | `TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD` unset, so routes redirect to `/login`.                                                                                                                                                                                                                                                                                                                                           | [ELE-7](https://linear.app/elevateforhumanity/issue/ELE-7)                                                               |
| `student-login-flow`, `student-career-resume`, `jordan-magic-link`, `hvac-live-lesson-playback`                                                                                         | 4 (+ skipped) | (c) env / seed                | No seeded student, disposable learner or QA learner. The specs fail loudly by design ("do not skip this acceptance").                                                                                                                                                                                                                                                                                                       | [ELE-7](https://linear.app/elevateforhumanity/issue/ELE-7), [ELE-11](https://linear.app/elevateforhumanity/issue/ELE-11) |
| `hvac-hero-playback`                                                                                                                                                                    | 4             | (c) seed                      | Depends on published HVAC course media.                                                                                                                                                                                                                                                                                                                                                                                     | [ELE-11](https://linear.app/elevateforhumanity/issue/ELE-11)                                                             |
| `homepage-responsive`, `complete-platform`, `critical-flows`, `critical-user-journeys`, `enrollment-flow`, `full-enrollment-journey`, `homepage-mobile-curation`                        | ~80           | (b) stale + (c) env           | They assert pre-redesign homepage copy that is not in the source (`Free Career Training`, `100% Free Training`, `Why Choose Our Programs`, `No tuition costs with WIOA`, `Could You Qualify`, `Demo Mode`). Their program and apply steps also need Supabase.                                                                                                                                                               | [ELE-9](https://linear.app/elevateforhumanity/issue/ELE-9)                                                               |
| `course-builder`                                                                                                                                                                        | 5             | (b) stale + (c) env           | Targets `/admin/lms/courses/new` → `/admin/lms/courses/{uuid}`. The canonical flow is `/studio/courses` (`AutomaticCourseBuilder` → `/studio/courses?courseId=…`). It also needs admin auth.                                                                                                                                                                                                                                | [ELE-10](https://linear.app/elevateforhumanity/issue/ELE-10)                                                             |
| `program-holder`                                                                                                                                                                        | 24            | (b) stale + (c) env           | Uses `/program-holder/apply` with old field names. The canonical form is Marketing `/apply/program-holder` (`ProgramHolderForm.tsx`). Login and dashboard need `TEST_PROGRAM_HOLDER_*`.                                                                                                                                                                                                                                     | [ELE-10](https://linear.app/elevateforhumanity/issue/ELE-10)                                                             |
| `program-e2e-flows` (payment APIs)                                                                                                                                                      | 7             | (a) app bug / (b) retired API | `/api/{barber,cosmetology}/setup-intent`, `activate-subscription` and `checkout/embedded`, `/api/barber/update-payment` and `/api/apprenticeship/hours` all return 404. BNPL clients still call `/api/{barber,cosmetology,cpr}/checkout/embedded`, and `CANONICAL_GUEST_CHECKOUT` points at the missing `/api/enroll/checkout`. The app callers have to be fixed or the routes restored before these assertions can change. | [ELE-8](https://linear.app/elevateforhumanity/issue/ELE-8)                                                               |
| `program-e2e-flows` (enroll checkout, LMS `apprentice/program-slug`)                                                                                                                    | 2             | (c) env                       | Both handlers call `requireAdminClient()` before the auth check, so they return 500 without `SUPABASE_SERVICE_ROLE_KEY`.                                                                                                                                                                                                                                                                                                    | [ELE-7](https://linear.app/elevateforhumanity/issue/ELE-7)                                                               |
| `program-e2e-flows` (Barber landing, apply, calculator, enrollment-success)                                                                                                             | 4             | (c) env                       | `/programs/barber-apprenticeship` renders "Something went wrong" without Supabase program and pricing data. `EnrollmentStatusPage` needs a session or enrollment to show a success state.                                                                                                                                                                                                                                   | [ELE-7](https://linear.app/elevateforhumanity/issue/ELE-7)                                                               |
| `program-e2e-flows` (Beauty PARIS × 3)                                                                                                                                                  | 3             | (b) stale + (c) env           | Past the choice page, `/apply/student/interview` renders an empty `main` without Supabase. The asserted heading "Payment calculator, BNPL, and coupon code" and the "may appear when the transaction is eligible…" copy no longer exist anywhere in source; the payment UI is now `UnifiedPaymentFlow`.                                                                                                                     | [ELE-8](https://linear.app/elevateforhumanity/issue/ELE-8)                                                               |

## Re-verification after fixes (Marketing + LMS, no Supabase)

`config-leaks.spec.ts` passes 14/14. `program-e2e-flows.spec.ts` + `config-leaks.spec.ts` gave 68 passed and 16 failed; 13 of those failures are in the rows above and 3 are the Beauty PARIS tests. Before the fixes it was 25 + 14 failing. Each remaining failure is listed above.

Not yet covered by a spec: `/workforce-training-indianapolis` is in `lib/public-revalidate-paths.ts`, but its page was also deleted in `e852db5230` and not recreated. Tracked in [ELE-9](https://linear.app/elevateforhumanity/issue/ELE-9).

## Required environment for a green gate

GitHub Actions secrets, read by `.github/workflows/e2e-desktop-chrome.yml`. Use a non-production
Supabase project.

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `TEST_ADMIN_EMAIL`, `TEST_ADMIN_PASSWORD` (seeded admin)
- `TEST_STUDENT_EMAIL`, `TEST_STUDENT_PASSWORD` (seeded learner enrolled in a program)
- `TEST_PROGRAM_HOLDER_EMAIL`, `TEST_PROGRAM_HOLDER_PASSWORD`
- Seed data: published programs and pricing, published HVAC course media, and the QA learner.
- Optional: `E2E_DB_LIFECYCLE=1` enables `enrollment-lifecycle.spec.ts`. It writes, then deletes,
  disposable records.

## Isolated portal prerequisites repaired on 2026-11-24

Run `45443372517` exposed missing prerequisites in shard 4. Every desktop shard now
runs the existing `provision-apprenticeship-e2e.mjs` lifecycle as well as the general
portal and learner/holder lifecycles. Its `GITHUB_ENV` outputs provide a dedicated
admitted apprentice and its assigned Host Shop; static account credentials are
not evidence of a current placement, registered standard, or certificate fixture.
All three cleanups run independently with `always()` and verify their own run IDs.

Job Ready also requires `scorm_packages`, `scorm_enrollments`, and `scorm_tracking`.
Those tables were absent from isolated project `isdgjcdabhxxozarmxta`. The scoped
repair is `scripts/qa/20261124183454_restore_isolated_qa_scorm_contract.sql`, kept
outside production migrations. It requires the independently installed private QA
project identity, the QA tenant, and absence of all three tables. It must not be
replayed over existing tables or applied to production.

The repair recreates the current production column, constraint, grant, ownership,
and privileged-session MFA contracts, with the same built-in UUID-v4 generator
used by the QA bootstrap. It registers the seven existing packages from
`scripts/sql/activate-job-ready.sql`; it copies no learner progress and makes no
changes to the Job Ready application access rules. `qa-scorm-contract.test.ts`
executes the SQL in Postgres and checks persistence, cross-user denial, privileges,
MFA, cleanup cascades, and refusal of an unverified or existing environment.

The focused QA migration was applied as version `20261124183853`, name
`restore_isolated_qa_scorm_contract`. Its source SHA-256 is
`9881e10d09116f0480a0d842dc4306edde3972c2463022373987f89f4f940759`.
Readback verified 38 columns, 17 policies, 25 grants, all three RLS settings,
seven active packages, and zero learner progress/tracking rows. The recorded
statement bytes and fingerprint match the reviewed source. This verifies the
database prerequisite; the full browser suite must still pass on the release
commit, including hosted course launch and saved-state reopening.

## Addendum — Dec 19, 2026: CI Required Gate queue race on 762e516a

On the `762e516a` run of PR #3399, every substantive check passed (40 success,
2 skipped), including all four E2E desktop-chrome shards — shard 1/4 passed with
the Case Manager canonical-login fix. The single failure was CI Required Gate,
which concluded failure at 15:46Z while the E2E workflow runs were still in
flight: those runs were only created at 15:39Z, roughly 1h50m after the push,
because the shared `desktop-browser-shard-*` concurrency queue was saturated.
The gate failure was a scheduling artifact of Actions queue latency, not a
test or code failure. This note is appended to re-trigger the full suite on
unchanged code so the gate can evaluate against completed E2E results.

## Addendum — Dec 19, 2026 (later cycle): rotating shard failures on a68e6c79

The full cycle triggered by a68e6c79 (runs 50511807611 / 50511807621 /
50511807575, completed ~17:19Z) passed every deterministic check — Lint,
TypeScript (marketing, lms, admin), unit/functional suites, Security Audit,
Compliance, Canonical Enrollment Database — and E2E shards 1/4 and 2/4.
The failures were E2E shard 3/4 (28m10s), E2E shard 4/4 (41m19s) and
Accessibility Tests (25m26s), with runtimes 2.5-4x the passing shard 2/4
(10m09s), and CI Required Gate failing downstream of them. On the prior
762e516a cycle the same code passed all four shards and Accessibility and
failed only the gate on queue latency. The failing set has now rotated
across three different subsets on unchanged code, which is the signature
of the shared `desktop-browser-shard-*` queue saturation documented above,
not of a defect in this change. No test was weakened and no assertion was
changed. This note is appended to re-trigger one full suite on unchanged
code so the gate can evaluate against a completed, non-rotated cycle.
