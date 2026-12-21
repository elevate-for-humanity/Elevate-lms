# Enrollment-to-exam validation proposal — December 21, 2026

Status: DRAFT FOR ELIZABETH GREENE. Do not merge, enable auto-merge, deploy, apply migrations, purchase, assign or reassign vouchers under this proposal. Existing progress, completion, results, enrollment and voucher records are unchanged.

## Finding and limits of attribution

Original inspected base: `9001adea0b5a4fb071f80fdfb29dbc2d6a5b80dc`. Reconciled proposal base: `51182b93f5622f6308b0e9cd974b923294c79ef5` (PR #3402 changed only CI/E2E trigger/evidence files; no mapping overlap). Integration and bookkeeping blueprint independently listed `QB-ONLINE` / `QB-DESKTOP`, despite the blueprint's dual ICBP/QBOCU credential identity and published program description. The request endpoint accepted a catalog code and used the newest program enrollment without an enrollment/exam relationship check. Its schema fallback discarded course/program context. These are source defects; none establishes the cause of Crystal's external Certiport session or voucher incident.

Open PR search on December 21 found #3442 (timed ICBP readiness), not an existing mapping/selection repair. Its eight changed files do not overlap this proposal. Readiness and identity validation are separate requirements; passing a school assessment does not establish voucher ownership or exam entitlement. Recheck #3442 before release, especially any future course source-version change.

## Proposed code

| Component | Change | Preservation |
| --- | --- | --- |
| Shared Certiport policy | Bookkeeping targets `ICBP` and `QBOCU`; exact reviewed course evidence required | `QB-ONLINE` resolves to `QBOCU` in memory; historical stored values unchanged |
| Bookkeeping, IT and entrepreneurship blueprints | Read shared target registry | Existing lesson identities, content, ordering and results unchanged |
| Entrepreneurship | New targets use `ESB-V2-US`; generic `ESB` remains historical catalog identity | No automatic conversion of an unspecified legacy version |
| Exam request POST | Require explicit enrollment ID; server loads owner, status, course and funding; validate BEFORE insert/notification | Existing open/voucher-assigned requests return 409 and are never overwritten |
| Request schema errors | Return unavailable; remove context-dropping legacy insert fallback | No migration replay or loss of evidence |
| All-provider scheduling POST | Compare authorization's enrollment/program/credential against exact server-owned program/course registry IDs before writes | Missing mappings deny new scheduling; existing results/assignments are untouched |
| Voucher policy | Separate verified SKU/type/channel/country compatibility from enrollment entitlement | Pure policy only; no ordering or voucher mutation capability |
| Existing CI preflight | Run the new policy tests and route boundaries within the existing job | No new workflow, deployment job, provider or paid purchase action |
| Program copy | Describe ICBP as foundational bookkeeping/accounting, rather than proof of QuickBooks software proficiency | No new credential or training-hours claim |

Eligibility is distinct from readiness, payment, proctor permissions and vendor session state. The proposed identity checks do not waive those gates.

## Official identity and voucher reconciliation

All codes below are **Elevate identifiers**, not asserted vendor SKU numbers or Compass IDs. Vendor codes, versions, languages and account-specific exam-only SKUs must be read from the actual authorized catalog before purchase. No exam-only SKU has been approved by this work.

| Course/program target | Official title | Internal target | Evidence / treatment |
| --- | --- | --- | --- |
| ICBP preparation | Intuit Certified Bookkeeping Professional | `ICBP` | Bookkeeping principles; separate from QBO software exam [1][2] |
| Published bookkeeping pathway's additional target | Intuit QuickBooks Online Certified User | `QBOCU` | Official acronym QBOCU; `QB-ONLINE` is an old Elevate alias [1][3] |
| Desktop | Historical QuickBooks Desktop identity | `QB-DESKTOP` | Retain historical reads; remove from new bookkeeping selection. No claim about universal retirement is made |
| Entrepreneurship | Entrepreneurship and Small Business (ESB) U.S. v.2 | `ESB-V2-US` | Version-specific; publisher documents retirement of original English/Spanish/French exams July 1, 2026 [6][7] |
| IT help desk | Information Technology Specialist — Networking; Cybersecurity | `ITS-NETWORKING`, `ITS-CYBERSECURITY` | Existing targets retained; issuer's voucher supports multiple ITS titles, which does not authorize all of them for a learner [8] |

The publicly verified Intuit product at `/p/12008243` includes a retake, covers multiple Intuit titles, and is US/CATC-specific [4]. It is **not** an approved substitute for Elizabeth's exam-only institutional product. Certiport CATC vouchers cannot be redeemed at Pearson VUE testing centers or OnVUE [5]. An Intuit family voucher does not make ESB compatible with bookkeeping. Do not substitute a course, practice test, bundle, site license or retake add-on.

Official pages disagree on an Intuit retake redemption period (Pearson page: 30 days; Certiport product page: 60 days) [1][4]. No universal retake period, new cut score, price or unverified institutional SKU is hardcoded. New ICBP/QBOCU catalog cut scores are unknown in this proposal; school percentages must not become vendor scaled scores.

## Read-only production evidence

Production project selected by its verified name `elevate`; all SQL was SELECT-only, with no identity, progress or result writes.

- `program_enrollments` has the expected ownership, status, program, course and funding columns. `lms_lessons` exposes `partner_exam_code` and `is_published`.
- Three active bookkeeping enrollments all reference `5a72b6d1-6a05-4294-832b-0a836ac4a74d`: **Intuit Certified Bookkeeping Professional — Elevate Exam Preparation**. That course has zero published coded exam lessons. A lesson-only guard would block those learners.
- Exact course metadata identifies `sourceVersion=icbp-elevate-rebuild-2026-10-31-v1`, official ICBP objective provenance and program `bd503ebf-d8e1-4c79-9efe-a72c001589b4`. The proposed narrow binding checks ID, program, published state, source version and absence of owner withdrawal. It permits ICBP only. It neither grants course access nor declares readiness.
- Course metadata's December 15 QuickBooks/MOS supplements are marked `authoring source saved; video approval and learner release pending`. They must not authorize QBOCU/MOS exams for this ICBP-only enrollment.
- The earlier course `2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285` retains explicit owner-withdrawal metadata. It is not automatically restored or granted exam eligibility.
- There are 31 program-credential associations and 35 training courses with a credential ID. The inspected associations have no exact simultaneous training-course/program/credential matches under the original direct join. Canonical course bridges must be reconciled before enabling broad scheduling enforcement; an empty match is not proof that a credential is inappropriate.
- `program_credentials`, `training_courses.credential_id` and `exam_authorizations.credential_id` reference **credential_registry**, while `course_credentials.credential_id` references **credentials**. These namespaces must not be joined by guessed names or silently treated as interchangeable. The proposed scheduler compares registry IDs and allows training course `id` or its explicit `canonical_course_id` bridge, within the same program.
- These Elevate tables currently contain zero exam authorizations and zero Certiport requests. This is not evidence that no external Certiport voucher or session exists. No portal inventory was changed or certified.

The historical `20260503000023_fix_exam_codes_and_add_icbp.sql` changes lesson ordering, drops/recreates constraints and deletes a lesson. It is not a safe mapping-only repair and is not rerun or edited here.

## Universal safeguard design and remaining implementation gates

The code is a reviewable candidate, **not universal purchase/assignment enforcement**. The public testing checkout currently sells family-level labels; external Certiport purchasing and assignment are manual portal actions. This draft does not pretend a helper can control those external actions.

| Boundary | Required authoritative evidence | Failure behavior |
| --- | --- | --- |
| Student exam selection | Verified session; explicit enrollment; unambiguous owner/status; exact course version; program + course credential/exam relationship | Reject missing/foreign/stale/unsupported bindings; never select newest enrollment |
| Every provider's purchase | Same evidence plus exact issuer title/version/language, institution permissions, reviewed exam-only SKU and supported title/channel/country | No invoice or vendor order until all match; no guessed SKU or broad-family fallback |
| Voucher assignment | Reload entitlement; vendor inventory proves correct recipient, unused/unexpired status, supported exact exam and intended channel | Deny mismatch; never rewrite/reassign an existing valid voucher automatically |
| Scheduling | Exact authorization, enrollment, course and credential; existing readiness/payment/accommodation/proctor gates | Deny mismatch; retain completed work and existing result evidence |
| Group booking | Verified participant roster and separate evidence for every enrolled learner | No family-only or organizer-only authorization |
| External testing-only candidate | Explicit verified external-candidate pathway and exact requested exam; distinct from enrolled student entitlement | Cannot bypass student rules by omitting enrollment or changing email |
| Database/service-role callers | Same invariant in the atomic write boundary, including direct API and worker paths | HTTP-only validation is insufficient |

The proposed next implementation should use a single reviewed selection record binding student, enrollment, canonical course/version, provider and exact exam/version/language to a specific verified product. Program-course-credential relationships need a proper multi-credential binding; one `training_courses.credential_id` cannot represent a dual certification by itself. Reuse `credential_registry` and explicit canonical-course bridges; do not create a competing credential registry or guess cross-registry IDs.

Before side effects, use a database transaction that locks the entitlement/selection and relevant voucher inventory, revalidates current mappings and status, records an audit decision and enqueues the existing billing/provider operation with a stable idempotency key. Schedule insertion and authorization status must be atomic (the existing route's two writes are not). Vendor calls cannot be made atomic with Postgres: use the existing outbox/idempotency machinery, store the vendor response, reconcile uncertain outcomes before any retry, and do not double-order. Revalidate again at assignment/scheduling; an earlier approval is not permanent permission.

Restrict mutations to authorized server paths and enforce equivalent database invariants against direct writes. Use versioned, future-effective catalog changes; do not retroactively alter historical evidence. Existing valid voucher assignments remain unchanged and may be recognized idempotently only for their original learner and exact exam. Unknown/contradictory historic rows go to a read-only exception report, not a cancellation or reassignment job. Existing external portal actions require a reviewed operational checklist until a vendor-supported enforcement interface is available.

### Release blockers (do not approve a production release yet)

1. Reconcile every active certification program's exact course/credential/version mappings and canonical bridges with published instruction; do not copy the public program's entire list onto an ICBP-only course. Registry inventory includes school certificates, state licenses and training completion cards, which are not all purchasable exams.
2. Verify institution-specific exam-only SKUs and availability in Certiport organization 90095549, and all other relevant issuer catalogs. Public retake listings are evidence of title compatibility, not purchase authorization. No voucher login/action is part of this change.
3. Implement the selection-record/transaction/database enforcement and connect it to actual billing and manual-assignment approval paths. The voucher pure guard is tested but intentionally has no ordering/assignment caller in this draft. Public family checkout remains an uncovered purchase path.
4. Add the explicit enrollment/eligible-exam selector to callers; the old `/certiport-exam` page redirects to public testing, and POST now requires enrollmentId. Preserve the independent external testing-customer flow and require participant-level validation for group orders.
5. Test direct writes, concurrency, stale/revoked enrollment between validation and side effect, duplicate orders, expired/used vouchers, database outage, admin permissions, new/renewed mappings and real authenticated billing rejection using disposable nonbillable fixtures. Current unit tests do not prove these integrations.
6. Complete exact-head CI, all app checks/builds and scoped authenticated acceptance. Only after Elizabeth reviews the proposal may merge/deployment be considered in a later authorized step. No deploy or auto-merge is enabled by this draft.

## Regression evidence

- Node policy/loader/voucher tests: 35 passed (`node --import tsx --test lib/testing/enrollment-exam-validation.test.mjs lib/testing/voucher-selection-policy.test.mjs`).
- Vitest route-boundary/registry tests: 11 passed. Side-effect clients are mocked; no real email, order, student write or vendor action.
- Cases cover ICBP vs QBOCU vs ESB/Desktop, prototype catalog keys, legacy code reads, exact source version, published course evidence, inactive/foreign/conflicting owners, multiple program/course identities, schema/lookup failures, no unbound fallback insert, preservation of existing voucher request, and rejection before insert/notification/scheduling writes.
- Strict isolated TypeScript and scoped ESLint: passed on final changed files. Final scoped real-app TypeScript checks also passed using each application's actual compiler options and complete imported dependency graph: Admin 1,693 source files and Marketing 1,675 source files, zero diagnostics. These are scoped checks, not a claim of full-app builds or all-root final checks.
- Marketing complete five-group app TypeScript check: 1,327 configured roots, all groups diagnostics=0 at the checkpoint before final blueprint reconciliation. Final recheck is required.
- App builds, full repository lint, complete CI, live browser acceptance and production deployment are not certified by these unit checks.

## Sources

[1] Pearson Intuit certifications (separate credentials and policies): https://www.pearsonvue.com/us/en/intuit.html

[2] Official ICBP exam description: https://certiport.pearsonvue.com/Certifications/Intuit/Certifications/Certify/Certified-Bookkeeping

[3] Official QBOCU title and dual-certification distinction: https://certiport.pearsonvue.com/Certifications/Intuit/Certifications/Certify/QuickBooks-Certified-User

[4] Official Intuit retail voucher WITH RETAKE (not a recommended exam-only purchase): https://store.certiport.com/intuit-exam-voucher-retake/p/12008243

[5] Official product types and delivery-channel restrictions: https://store.certiport.com/getting-started

[6] Official ESB U.S. v.2 retail product (contains retake; no purchase authorized): https://store.certiport.com/esb-v2-exam-voucher-with-retake/p/12006429

[7] Publisher's July 1, 2026 retirement notice: https://certiport.pearsonvue.com/CATCs/Newsletter-archive/CATC_1-15-26.pdf

[8] Official ITS voucher/title compatibility (contains retake; no purchase authorized): https://store.certiport.com/it-specialist-exam-voucher-retake/p/12007233

Repository sources at inspected base:
- https://github.com/elevate-for-humanity/Elevate-lms/blob/9001adea0b5a4fb071f80fdfb29dbc2d6a5b80dc/lib/partners/certiport.ts
- https://github.com/elevate-for-humanity/Elevate-lms/blob/9001adea0b5a4fb071f80fdfb29dbc2d6a5b80dc/data/programs/bookkeeping.ts
- https://github.com/elevate-for-humanity/Elevate-lms/blob/9001adea0b5a4fb071f80fdfb29dbc2d6a5b80dc/supabase/migrations/20260503000023_fix_exam_codes_and_add_icbp.sql
- https://github.com/elevate-for-humanity/Elevate-lms/pull/3442
