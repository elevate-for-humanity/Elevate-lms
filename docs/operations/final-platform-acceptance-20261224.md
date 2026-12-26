# Final platform stabilization and production acceptance — 2026-12-24

Baseline: d91a5438683c99237778b9538612ef14057e0e1b. 15/16 push workflows passed; Integrity Gate failed. This is a coordination/acceptance ledger, not implemented repairs or proof of production stability. Existing owners retain implementation ownership; integrate their fixes rather than duplicate PRs. Freeze unrelated features until acceptance.

## P0 confirmed gate findings
Evidence: https://github.com/elevate-for-humanity/Elevate-lms/actions/runs/51655254222/job/159670918019
- [ ] Investigate and resolve all 11 blocking NO_AUTH findings under apps/admin/app/api/admin/hub-operator/: bookings/[kind]/[id], earnings/[id]/paid, grants, hub-site, nda, providers/[id], providers, rooms/[id], rooms, services/[id], services (each route.ts). Trace actual shared guards and tenant ownership; test anonymous, wrong role, cross-tenant, authorized and mutation cases. If scanner false positive, prove guard semantics and add regression, not blanket exemptions.
- [ ] Reconcile 156 nonblocking NO_AUTH findings and two error disclosure reviews (marketing course-builder and store/cart-checkout); classify intentional public endpoints and fix actual defects.
- [ ] Integrate existing #3493 after review: document AI_MODEL_GEMINI_TTS, AI_MODEL_OPENAI_CHAT, AI_MODEL_OPENAI_TTS, AI_MODEL_TEACHING_AUTHORING; validate runtime config without exposing secrets.
- [ ] Assign distinct appropriate card and hero imagery to manufacturing-technician and building-services-technician; fix canonical registry and rerun hero/media gates.
- [ ] Resolve missing required lead media on /prestige-elevation, /prestige-elevation/barber, /rise-forward-foundation, /donate.
- [ ] Review sitemap omissions /microcourses, /partners/host-shop/apply, /career-services, /services, /sites/2exclusive-platinum-cleaning; include eligible canonical public pages only.
- [ ] Review UltraVideoPlayer quality button, duplicate lead media groups and low-media warnings; fix genuine UX defects, preserve intentional reuse and accessibility.
- [ ] Integrate existing #3494 HVAC scene pin synchronization after review; retain selection persistence assertions.
- [ ] Verify CI coverage omitted by workflow permission errors in #3486 and #3487; authorized workflow owner restores required tests.

## P0 production, data and security acceptance (unverified)
- [ ] Inventory every deployed service, domain, tenant, route, API, cron, worker and integration against current repository and production configuration; attach coverage matrix, owner and evidence for every item. Reconcile all open issues and existing recovery ledger; no untracked critical work.
- [ ] All 16 baseline workflows and all additional required checks green on exact release SHA; unit, integration, E2E, accessibility, security, dependency and container tests; no bypasses.
- [ ] Verify Cloud Run revision/image digest, traffic allocation, health, logs, rollback, secrets, service identities, backups and restore rehearsal; reconcile migrations against production ledger, RLS and grants; no destructive changes to real records.
- [ ] Validate PARIS/ELLIE/ZORA/LIZZY and reconcile expected ELLIS role with configured roster; dispatch, claims, retries, leases, idempotency, dead-letter recovery, authorization, audit, code repair, test/merge/deploy and rollback. Reconcile 116 block repairs across 12 batches individually with no duplicates; validate worker traces and model credential recovery. Confirm actual production migrations for #3491.
- [ ] Resolve previously reported attendance summary service authentication, internal notification authorization, false delivery accounting and Indianapolis date handling; test morning reminders and missed check-ins. Verify delivery receipts and deduplication.

## P1 end-to-end acceptance (not presumed broken)
- [ ] Public marketing, SEO, accessibility/mobile, all programs and tenant sites, application EN/ES, optional tax ID, host referral, duplicate/withdrawn handling, CRM, welcome notifications, admissions, funding, enrollment, checkout and status tracking.
- [ ] All roles: admin, staff, instructor, student, graduate, apprentice, host shop, program holder, employer, workforce partner, tenant and other registry roles; role isolation, navigation, onboarding, record access, uploads and exports.
- [ ] All active curricula: correct approved hours, lesson order, content quality, assignments, interactive/3D tasks, workbook answer persistence, progress, completion, certificates, accommodations, mobile; preserve existing progress. Verify bookkeeping weekly flow, beauty flexible theory and HVAC equipment/workbooks. Verify career services/resume/jobs after graduation, without bypassing suspension.
- [ ] Apprenticeship timeclock, geofence, OJT/RTI, approvals, transfer hours, wage/reporting and attendance; no duplicate or lost hours.
- [ ] Payment providers, subscriptions, deposits, refunds, webhook replay, ledger reconciliation, store fulfillment, inventory, certification exam/course matching, vouchers, scheduling and results; sandbox or approved nonfinancial fixtures only.
- [ ] Course builder canonical route, learner preview, publishing gates, AI authoring, media and licensing; no incomplete lessons published.
- [ ] Interoffice email, application routing, Android notifications, phone/voicemail, Telnyx, PWA install on Android and intended Google Play artifact/requirements; no publishing without approval.
- [ ] Tenant website builder, domain routing, client access, tax software/Drake integration boundaries, grants/workforce reporting, CRM, analytics, document workflows and all discovered external integrations; verify separately any external regulatory approvals rather than claiming certification.
- [ ] Cost: measure Cloud Run, database, model and CI usage; verify self-hosted runner routing, concurrency and duplicate dispatch prevention; set budget alerts and document measured savings without degrading service.

## Exit contract
Each item requires status (pass/fail/not applicable with rationale), owner, source SHA, test/run URL, production revision where applicable, timestamp and sanitized evidence. Fix actual defects in existing owner branches, link them here, rebase/retest on final SHA. No duplicate implementation, no gate weakening, no production secrets/student PII in PR, no live charges or destructive tests. Require zero unresolved release-blocking defects and explicit owner acceptance of any nonblocking residual risks; document monitoring, incident runbook and rollback. Do not mark complete or merge this ledger as a substitute for implementation. Scope is current platform, not new feature expansion; inventory may reveal additional work which must be reconciled before signoff.
