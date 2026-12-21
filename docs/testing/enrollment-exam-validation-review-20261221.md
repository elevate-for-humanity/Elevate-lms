# Enrollment-bound certification safeguards — December 21, 2026

Implementation in PR #3444. Production enforcement is NOT active. No vouchers were purchased, assigned or reassigned, and no production student data was changed.

## Defect and correction

The original integration omitted ICBP, offered Desktop for bookkeeping, and accepted an exam without proving its relationship to the selected enrollment. Scheduling used separate writes. Family-level checkout did not verify each participant. These source defects do not establish the cause of an external Certiport session failure.

Shared program targets now distinguish ICBP, QBOCU and version-specific ESB U.S. v.2. Historical QB-ONLINE reads resolve to QBOCU without rewriting records. New catalog entries do not invent cut scores. The active ICBP preparation course authorizes ICBP only; unpublished QuickBooks/MOS supplements do not establish eligibility.

## Implemented boundaries

| Boundary | Enforcement |
| --- | --- |
| Student selection | Authenticated, confirmed identity; explicit owned enrollment; eligible status; exact published course, source version, program and canonical credential identity |
| All-provider checkout | Each participant supplies a server-issued selection. Exact exam/version/language, reviewed exam-only product, country/channel, payer and amount must agree before invoice reservation or vendor calls |
| Database callers | Real PostgreSQL triggers enforce invoice, booking, authorization, voucher and scheduling invariants; service-role calls cannot bypass the trigger checks |
| Voucher recording | Correct recipient, issuer evidence, unused state and future expiration required. Existing codes/recipients cannot be replaced or reassigned |
| Scheduling | One atomic RPC checks existing readiness authorization, enrollment and required assigned voucher, inserts the schedule and updates authorization; retries are idempotent |
| Group booking | Verified per-student roster; duplicate students, mixed exams and organizer-only evidence rejected |
| External candidates | Explicit reviewed external pathway only; an enrolled learner cannot omit enrollment to bypass entitlement |
| Administration | Review controls in the existing testing-center workspace; evidence-backed, versioned catalog approvals, canonical identity history and append-only audit events |

Catalog definitions and selection identities are immutable. Changing a course source version invalidates old eligibility until reviewed. Valid previously assigned vouchers and paid financial evidence are preserved when a product approval retires. Historical examination outcomes can still be recorded after withdrawal. Funded selections cannot create a self-pay invoice: the payment path is derived again from the enrollment in PostgreSQL, and the UI routes them to staff funding review.

The migration does not alter lessons, progress, enrollment status or examination results, and does not replay the historical lesson-reordering/deletion migration.

## Evidence and remaining release gates

Read-only production inspection found three active bookkeeping enrollments bound to the published ICBP preparation replacement course. Its source metadata supports the ICBP course identity, but an objectives-document date is not an issuer examination version. No canonical exam identities or course approvals are automatically seeded; the exact issuer version/language requires evidence-backed review. QuickBooks/MOS additions remain unreleased. The old course retains owner-withdrawal metadata. Credential registry and legacy credentials are different namespaces; the implementation uses credential_registry consistently.

The catalog supports every provider through explicit exact-course targets; it does not guess missing relationships for other programs. The existing program-credential/course associations require reconciliation before global activation. The admin review queue exposes these gaps.

Official ICBP and QBOCU are separate certifications [1–3]. Internal Elevate exam codes are not vendor SKUs or Compass examination identifiers. CATC, OnVUE and testing-center products must not be interchanged [5]. Public retail Intuit, ESB and ITS examples include retakes and are not authorization to substitute for an institutional exam-only voucher [4,6,8]. Institutional receipts confirm an exam-only Intuit product, but account inventory and the current catalog do not establish a universal version/language entitlement or approved student retail amount. No product or price is automatically seeded.

The migration installs with private enforcement_enabled=false. This deliberately preserves operation of the currently deployed applications during staged rollout. New proof issuance fails closed until activation. Activation is restricted to the database administrator, not the web service role.

Release sequence:
1. Review the exact PR head and pass protected CI, all application builds and security checks.
2. Reconcile the non-production schema with production dependencies using the established migration process. QA currently lacks the authorization/scheduling/request tables; do not fabricate parity by omitting those checks.
3. Apply the additive migration in QA; approve exact published course/credential identities and institution-authorized exam-only products with evidence, prices, channels and expiry.
4. Run authenticated acceptance for learner, cross-student denial, group payer, staff voucher evidence and concurrent scheduling. Use synthetic records and no live orders or assignments.
5. Deploy the same verified application commit through the normal Google pipeline. Apply the additive production migration with enforcement disabled, reconcile approved catalog data, verify all application versions, then activate and repeat no-purchase acceptance.
6. Preserve legacy valid invoices/assignments. If rollback is needed, disable new enforcement and restore the prior application release; retain the additive tables and audit history rather than deleting records.

Until these gates pass, this PR must not be described as universal active protection or a verified live repair. Manual external vendor portal actions remain outside application enforcement and require the same human verification before any transaction.

## Validation

- Actual migration executed in embedded PostgreSQL: 20 passing tests, including staged activation, NULL status, ownership, direct-write bypass, atomic billing/scheduling, immutable evidence, expired products, retired products with valid assignments, payment/result preservation and role permissions.
- Core route/authentication/redirect/Ellie regression run: 52 passed across four files.
- Verified booking and existing appointment picker: 12 passed across two files.
- Neighbor billing/calendar/provider regression run: 27 passed across five files (overlaps core coverage; counts must not be added).
- Full Marketing, Admin and LMS typecheck completed with zero diagnostics. Repository lint passed after removing a temporary local-script diagnostic. Migration lint passed across 1,618 files. Local Marketing optimization ended with SIGKILL; no complete local build artifact was produced. Hosted exact-head builds and authenticated runtime/production acceptance remain required.
- Existing CI preflight runs PostgreSQL and actual checkout/UI boundary tests. External vendor side effects are mocked in unit tests; PostgreSQL tests use synthetic identities only.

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
