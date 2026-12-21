# Learner dashboard and career audit — December 21, 2026

## Verified findings

A completed program enrollment with a prior active access grant is rejected by the active paid-admission gate. Upload is an allowed admission route, but its career/resume next steps were gated: the same learner could upload successfully and then be redirected to access-pending. Free authenticated career support is now classified separately, without reopening paid coursework or inventing payment history. The home, progress, certificates and calendar routes additionally accept a completed enrollment only with a prior access grant, matching ownership and explicit absence of revocation/cancellation/suspension/refund. All other course-admission rules are unchanged.


The live administrator support preview reaches the learner dashboard and primary navigation. Career, credential-upload and resume-builder pages used the authenticated actor instead of consistently resolving the selected learner. This produced conflicting completion/submission displays during support reviews. The patch uses the existing verified preview authority and explicitly disables upload/save controls in preview. It does not issue a student token, bypass role checks or change mutation API ownership.

The government career feed could replace an empty location search with a nationwide search and merge nationwide cached rows into local results. The learner path now requests strict locality and excludes cached rows without an explicit matching location. No location means a prompt to supply one, rather than a nationwide feed. Other existing non-learner callers retain their explicitly requested legacy fallback behavior.

The credential and resume forms also exposed enabled submit controls before hydration, allowing a native browser navigation before their upload handlers were attached. Server-rendered upload controls are now disabled until ready, use POST multipart fallbacks, and reject duplicate busy submissions.

The credential form treated any successful HTTP response as success, including a followed redirect returning HTML. It now requires JSON and a durable upload ID before resetting the form or showing next steps. Interrupted sign-in leaves an actionable error and keeps the selected file. This is a confirmed shared weakness; without the reported destination or a learner-session trace, it is not proof of the historical redirect's cause. A credential document's Preview link intentionally redirects to a short-lived protected storage URL; that separate behavior is not treated as an upload failure.

## Changes

Both learner job surfaces expose location, occupational keywords, explicit experience level, minimum/maximum pay and pay period. Filters apply before the result cap. Pay requires a stated period and an overlapping advertised range; unknown pay periods do not match, and hourly pay is never guessed from an annual amount. USAJOBS remuneration descriptions are retained and cents are preserved. Employer-posted positions retain their existing detail/application workflow. Government positions open their official application destination. No applications are submitted automatically.

Upload completion points to the canonical personalized career page. Existing credentials, resumes, progress and applications are not changed. Pending uploads and self-declared resume credentials remain interests, never verified qualification claims.

## 3D runtime wiring repair

The lesson page mounted a generic guided renderer, while the tested library adapter was not called by that renderer. Most registered code-built scenes therefore had no path into chapter lessons. Only the separately defined scored Tier-2 example and pilot existed; no new scored task definitions or completion requirements are fabricated here.

The runtime renderer now lazily uses the existing scene adapter for registered equipment, preserves the GLB viewer, and supplies accessible equipment controls if GPU rendering fails. A chapter equipment explorer exposes the existing manifest's scene choices in the actual lesson and read-only course preview. Scene selection and inspection are local exploration only: they do not write lesson, workbook, scoring or completion records. Existing scored tasks retain server replay, revision checks, saving and scoring. Task-specific selection/input resets now occur in the same render as a confirmed task transition, preventing a delayed passive effect from erasing the next part selection.

The previously isolated adapter playthrough now enters through the same renderer the lesson uses. It verifies scene pins, one saved action per task interaction and sequential expected revisions. Additional cases verify chapter scene switching without API writes, unrelated-course exclusion, and continued equipment interaction after a rendering failure. The existing exact-release HVAC browser acceptance now requires a real split-system canvas and a working part pin; discovery alone cannot certify GPU rendering.

## Dashboard coverage and limits

| Destinations | Live administrator observation |
| --- | --- |
| Dashboard; courses; assignments; calendar | Loaded. Assignment and calendar views explicitly marked read-only |
| Credential upload; resume builder; career feed | Loaded, but inconsistent preview identity confirmed; fixed in this patch |
| Support; Job Ready; progress; certificates; onboarding; documents; agreements; handbook; profile; messages; community | Reached the deliberate administrator support boundary. This is not proof of learner failure or successful learner interaction |
| Instructor and class times | Loaded; schedule absence is displayed, not fabricated |
| Interoffice email | Destination reached; detailed learner mailbox interactions remain unverified |

A full authenticated disposable-learner navigation regression now covers all 21 dashboard/career destinations in the existing career E2E spec, checks redirects/HTTP errors, and verifies filter state. It is not represented as executed locally: browser binaries and provisioned learner credentials are unavailable here. Actual learner-session upload/resume/application acceptance and the exact reported redirect remain release gates. Do not weaken support-preview restrictions to simulate a learner session.

## Validation

- 61 focused tests across 12 files passed; 35 actual workspace-layout tests additionally passed: locality fallback, cached-job isolation, keywords/pay/experience, upload redirects and confirmed receipt, resume save/import preservation, enrollment ownership, preview authority and career-plan data.
- 44 Node admission/transport/access checks passed, including completed, pending, revoked, foreign and incomplete ownership evidence.
- Scoped final LMS compiler graph: 3,426 imported files, zero diagnostics; scoped ESLint and diff checks passed. Full LMS typecheck and final exact-head protected CI are tracked in the PR.
- 655 workbook, simulation, 3D, lesson-progress and course-access tests passed across 69 suites on the final chapter integration. Fourteen scene-library/hotspot assertions and four barber workbook alignment assertions passed; the latter require the tsx alias-aware Node loader.
- Browser CI initially failed during discovery because a shared HVAC JSON import lacked Node's required import attribute. Existing repair PR #3445 is incorporated as a dependency, preserving its commit. Exact-head discovery is verified before another browser run; runtime acceptance is still pending.
- Existing PR #3443 is extended; no duplicate feature PR or production deployment is created.

USAJOBS source contract: https://developer.usajobs.gov/api-reference/get-api-search (LocationName/Radius and remuneration amount/interval description). Employer text locations are matched as tokens; this is not geocoded radius matching. ZIP-radius searching applies only to the live government provider; unknown cached ZIP positions are excluded.
