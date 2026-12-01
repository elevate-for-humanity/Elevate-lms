# Isolated QA security repair — December 1, 2026

Target: `elevate-lms-qa`, project `isdgjcdabhxxozarmxta`.

## Applied database correction

The November 28 advisor alert identified `public.jri_participants` with RLS
disabled. December 1 catalog inspection confirmed that anonymous and signed-in
API roles had table privileges and that the table contained zero rows. The
current participant list and creation endpoint use a server service-role client
after administrator authorization; no direct browser access is required.

The exact statement recorded in Supabase migration history is preserved in
`migrations/20261201151924_qa_jri_rls_and_internal_trigger_security.sql`.
Migration `20261201151924`, named `qa_jri_rls_and_internal_trigger_security`,
was applied at 15:19:24 UTC on December 1, 2026 to the named QA project.
This file is an applied-QA record and remains outside `supabase/migrations`.
Use the control-plane project identifier when applying QA stages; this record
must not be replayed as a production migration.

The repair enables JRI RLS, revokes both table and column grants from `PUBLIC`,
`anon`, and `authenticated`, and preserves service-role CRUD with an explicit
service-only policy. It also revokes client execution of the two internal
trigger functions `paris_ledger_deletion_gate` and
`route_application_to_program_holder_v1`, and fixes the search paths of
`mark_forwarding_settings_changed`, `normalize_application_contact`, and
`update_workone_survey_updated_at`. It does not change participant rows or
replace trigger bodies.

## Prevention before browser acceptance

`qa-database-security-preflight.sql` was installed through the QA control plane
as migration `20261201173232` (`qa_database_security_preflight`). The
stage refuses any identity anchor other than the exact QA project. It creates
`public.qa_database_security_findings()`, a read-only `SECURITY INVOKER` function
with an empty fixed search path and execution granted only to `service_role`.
The function reads PostgreSQL catalogs only and reports:

- Any ordinary or partitioned public table with RLS disabled.
- A missing JRI table or browser table/column privileges on JRI, including
  inherited `PUBLIC` privileges and PostgreSQL 17's `MAINTAIN` privilege.
- Missing service-role JRI CRUD privileges.
- Missing protected internal triggers, restored browser execution of those
  triggers, or changed/missing fixed search paths on the three repaired helpers.
- Client execution or `SECURITY DEFINER` drift on the preflight function itself.

The existing `verify-e2e-service-config.mjs` calls this function in both its
infrastructure-only and full phases. A missing function, denied query, malformed
response, or nonempty findings result fails preflight. The existing workflow
therefore stops before disposable identities and browser fixtures are created.
The schema check also verifies the JRI fields used by the administrator list.

## Lesson eligibility isolation

Migration `20261201173237` (`qa_lesson_access_security`) applies
`qa-lesson-access-security.sql`. The matching bootstrap function now runs as
`SECURITY INVOKER`, binds authenticated callers to their own user ID, and
preserves explicit target checks for `service_role`. Its existing publication,
enrollment, payment, approval, access-grant, and revocation conditions remain.
Production's separate educator and pacing wrappers are not changed.

After deployment, transaction-local database-role checks on the hosted QA
project returned `true` for an eligible learner's own lesson, `false` for that
learner checking a different eligible learner, and `false` for a missing lesson.
The service role returned `true` for both eligible target learners. These were
read-only database-role simulations, not browser sign-ins.

## Hosted verification

- All 150 ordinary/partitioned public tables have RLS enabled.
- JRI retains zero records; anonymous and authenticated direct SELECT attempts
  both return SQLSTATE `42501` (permission denied).
- Effective table and column privilege checks deny both client roles; service
  privileges and the actual service-role read remain available.
- `qa_database_security_findings()` returns an empty result under `service_role`.
- The security advisor scan completed with no critical findings. The only
  remaining warning at this verification was `auth_leaked_password_protection`.
- No JRI REST requests appeared in the inspected preceding 24-hour edge-log
  window. This is a limited log check, not proof that no historical access or
  exposure occurred.

## Focused verification

Run:

```sh
node --test tests/worker/e2e-service-config.test.mjs tests/worker/e2e-google-migration-contract.test.mjs tests/worker/qa-database-security-postgres.test.mjs tests/worker/qa-lesson-access-security-postgres.test.mjs
```

The PostgreSQL test uses the existing pinned PGlite dependency. It applies the
recorded repair and the prevention stage to an isolated in-memory database,
then exercises actual role permissions, service CRUD, preservation of an
existing row, wrong-project rejection, inherited and column-level grant drift,
new public tables without RLS, internal-trigger execution and function search
path drift. It creates no remote fixtures.
The combined suite passed 85 tests. The CI preflight job runs these checks.
Actual hosted advisor results and authenticated browser acceptance are separate
evidence; these tests do not certify the production database or runtime.
