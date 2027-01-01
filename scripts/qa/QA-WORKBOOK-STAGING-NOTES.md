# QA Workbook Staging — Notes

Package: `qa-workbook-staging.sql` (this folder)
Target: isolated QA Supabase project only — elevate-lms-qa, project ref
`isdgjcdabhxxozarmxta`
Derived: December 28, 2026, read-only, from GitHub main of
`elevate-for-humanity/Elevate-lms` as it stood after commit `4f3871ac7724`.
Nothing was applied anywhere. No database was touched. No sign-in was used.

American spelling throughout. "Staged" below means "included in the package
file," never "applied" — application is a separate, later step.

---

## 1. Ordered source list

Every statement in the package traces to one of these files, applied in this
order. All were read in full from GitHub main unless marked otherwise.

| # | Source | What the package takes from it |
|---|--------|--------------------------------|
| S1 | `scripts/qa/qa-portal-e2e-schema-contract.sql` | Part A: `public.course_lessons`, `public.lesson_progress`, `private.can_access_course_lesson(uuid,uuid)`, `public.can_access_lesson(uuid,uuid)`, the `qa_*` policies and grants for both tables. Part C: `public.can_edit_digital_workbook(uuid)` (QA form). Seed INSERTs and the contract's own workbook tables/policies are NOT taken (see §5). |
| M1 | `supabase/migrations/20261028003222_digital_workbook_account_saves.sql` | Part B: the three workbook tables and their indexes. Part C: `rpc_private.workbook_program_access` (founding form), `rpc_private.workbook_admin_read`, `public.save_digital_workbook_section`. Part D: RLS enablement, table grants, and the founding forms of `workbook_assigned_read`, `workbook_response_owner_read`. |
| M2 | `supabase/migrations/20261028022303_store_workbook_purchase_access.sql` | Part D: final forms of `workbook_response_owner_insert` and `workbook_response_owner_update`. Its `workbook_assigned_read` widening and `rpc_private.workbook_purchase_access` are NOT staged (prerequisite, §3). Its data INSERTs (products rows) are excluded. |
| M3 | `supabase/migrations/20261028031137_workbook_original_pdf_delivery.sql` | Part B: `ALTER TABLE public.digital_workbooks ADD COLUMN IF NOT EXISTS pdf_storage_path text;` only. Storage-bucket guard and path backfill excluded (storage prerequisite + data). |
| M4 | `supabase/migrations/20261028213902_workbook_course_companion_access.sql` | Not replayed. It only restated `workbook_section_assigned_read` around `rpc_private.workbook_lesson_published(uuid)`; M5 replaced that form outright. Noted so the chain is complete. |
| M5 | `supabase/migrations/20261203101851_active_workbook_sections_independent_of_lesson_release.sql` | Part D: final production form of `workbook_section_assigned_read`, including its policy comment. |
| M6 | `supabase/migrations/20261210040500_allow_bookkeeping_workbook_self_check.sql` | Part E: answers-CHECK swap (adds the `selfCheck` key with trim/length rules), `rpc_private.guard_bookkeeping_workbook_self_check()`, trigger `guard_bookkeeping_workbook_self_check`. |
| M7 | `supabase/migrations/20261210040600_validate_bookkeeping_workbook_self_check.sql` | Post-commit step only, kept commented at the end of the package, exactly as the source orders it (separate transaction). |
| M8 | `supabase/migrations/20261214122000_workbook_editor_release.sql` | Part A: the `course_lessons_status_check` and `course_lessons_editor_private` constraints (the migration's first statement, verbatim). Everything else in M8 is editor machinery over unstaged tables plus a data UPDATE — excluded (§5). |
| M9 | `supabase/migrations/20261220130000_workbook_responses_section_fk.sql` | Part E: the guarded foreign-key re-assertion, verbatim. A no-op on a fresh QA database (the founding FK already exists); kept so the package asserts the same invariant. |

Function lineage files read in full to establish "current form on main"
(code search confirmed the complete set of migrations touching each object;
totals: `digital_workbooks` 10 files, `digital_workbook_sections` 8,
`digital_workbook_responses` 6, `save_digital_workbook_section` 1,
`can_edit_digital_workbook` 3, `workbook_program_access` 5):

- `20261118212718_assigned_educator_materials_read_and_holder_course_mapping.sql` — added the instructor branch to `workbook_program_access`; also carries a production `public.can_access_lesson(uuid,uuid)` (not staged; §3, §4).
- `20261210151333_align_hvac_instructor_workbook_license.sql` — restated `can_edit_digital_workbook` and `rpc_private.assigned_educator_course_read(uuid)` (prerequisite bodies, §3).
- `20261212070000_holder_program_course_read.sql` — added the program-holder branch to `workbook_program_access`; defines `rpc_private.holder_program_course_read(uuid)` and `rpc_private.holder_program_workbook_read(uuid)` (prerequisites, §3).
- `20261214130000_learner_enrollment_identity_or_predicates.sql` — current production forms of `workbook_program_access` and `can_edit_digital_workbook` (reproduced in §3; not creatable in QA yet).

Reviewed and excluded after reading:

- `20261209003000_barber_workbook_client_records_section.sql` — data-only INSERT of one workbook section row. Excluded (no data in this package).
- `20261210160500_protect_hvac_workbook_attempts.sql` — touches `course_practical_reviews` only; no workbook DDL.
- QA bootstrap files used to verify what QA already has (§2):
  `scripts/qa/ISOLATED_QA_BOOTSTRAP.md`,
  `scripts/qa/establish-isolated-qa-project-identity.sql`,
  `scripts/qa/bootstrap-core-schema-20261119.sql`,
  `scripts/qa/bootstrap-core-read-policies-20261119.sql`,
  `scripts/qa/bootstrap-profile-read-policies-20261119.sql`.
- `lesson_progress` amendment set read for the underivable finding (§4):
  `20260216000007_lesson_progress_tenant_policies.sql`,
  `20260216000009_lesson_progress_partner_access.sql`,
  `20260216000010_lesson_progress_partner_access_fix.sql`,
  `20260401000004_lesson_progress_audit_trigger.sql`,
  `20260501000002_lesson_checkpoint_enforcement.sql`,
  `20260513000001_barber_lesson_progress.sql`,
  `20260707000001_critical_missing_tables.sql`,
  `20261224123000_*.sql` (one-off data UPDATE; attests `progress_percent`).
- `supabase/migrations/00000000000000_baseline.sql` — 804-byte no-op
  placeholder; see §4.

---

## 2. Prerequisites — what QA already has vs. what it lacks

### QA already has (verified from the bootstrap files above)

- `private.qa_environment_identity` — the package guard keys on it.
- Schemas `private`, `rpc_private`, `security_private` (created by the
  read-policy bootstraps). The package re-issues `CREATE SCHEMA IF NOT
  EXISTS` for all three as no-ops.
- `security_private.privileged_session_mfa_satisfied()` — the one helper
  `rpc_private.workbook_admin_read()` needs.
- `public.programs` — FK target of `digital_workbooks.program_id`.
- `public.courses` — FK target of `course_lessons.course_id` and
  `lesson_progress.course_id`; carries `program_id`, `is_active`, and
  `status` of type `public.course_status` ('draft','published','archived'),
  which the staged helpers read.
- `public.program_enrollments` — carries every column the staged helpers
  and policies read: `user_id`, `student_id`, `program_id`, `course_id`,
  `status`, `payment_status`, `access_status`, `approved_at`,
  `approved_by`, `access_granted_at`, `revoked_at`, `cancelled_at`,
  `suspended_at`, `refunded_at`.
- `public.profiles` — read by `workbook_admin_read` (`id`, `role`).
- `auth.users` — FK target of `lesson_progress.user_id` and
  `digital_workbook_responses.user_id` (present in every Supabase project).
- The QA `lessons` table from the core stage exists and is deliberately
  NOT touched; it is a different table from `course_lessons`.

### QA lacks (all named as prerequisites, none silently included)

For the package as staged: nothing further. Every object in the package
creates cleanly against the QA-has list plus Part A.

For parity with current production workbook access (the delta register in
§3), QA lacks:

- Store tables: `public.products`, `public.user_entitlements`,
  `public.store_orders` — read by `rpc_private.workbook_purchase_access(uuid)`
  (M2). Their founding DDL lives in store migrations outside this package's
  source sweep and was not derived here (§4).
- Instructor licensing set: `public.instructor_assignments`,
  `public.instructor_curriculum_licenses`, `public.agreement_versions`,
  `public.license_agreement_acceptances` — read by
  `rpc_private.assigned_educator_course_read(uuid)` (current form in
  `20261210151333`).
- Program-holder set: `public.program_holder_programs`,
  `public.program_courses` — read by
  `rpc_private.holder_program_course_read(uuid)` /
  `rpc_private.holder_program_workbook_read(uuid)` (`20261212070000`).
  (QA has `public.program_holders`; that is a different table.)
- `rpc_private.paced_lesson_access(...)` — referenced only by the
  superseded M1/M4 forms of `workbook_section_assigned_read`. The final
  M5 form does not reference it, so it is not needed.
- Production `lesson_progress` support set: `get_current_tenant_id()`,
  `is_admin()`, `is_super_admin()`, `public.training_enrollments`,
  `public.apprentice_placements`, `public.shop_staff` — read by the
  production tenant/partner policies and triggers. Not staged; QA-scoped
  S1 policies stand in their place (§3).
- `rpc_private.can_access_lesson(uuid)` — referenced by production
  `public.can_access_lesson(uuid,uuid)`; its defining migration was not
  located in this sweep (§4).

---

## 3. Production-delta register

Everything the Bookkeeping student flow exercises — read own workbook,
read its sections, insert/update own responses through
`save_digital_workbook_section`, self-check answers, lesson reads, progress
rows — is staged at current production behavior. The deltas below are the
places where the staged form is knowingly NOT the current production form,
each blocked on a named prerequisite from §2. Nothing here is silent: each
delta is also commented at the statement site in the package.

### D1. `rpc_private.workbook_program_access(uuid)` — staged: M1 founding form

Current production form (`20261214130000`, verbatim) — stage this once the
instructor and program-holder prerequisites exist:

```sql
CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.program_enrollments e
    WHERE (e.user_id = (SELECT auth.uid()) OR e.student_id = (SELECT auth.uid()))
      AND e.program_id = p_program
      AND e.revoked_at IS NULL
      AND e.status IN ('active','enrolled','in_progress','confirmed','completed')
  ) OR EXISTS (
    SELECT 1 FROM public.courses c
    WHERE c.program_id = p_program AND rpc_private.assigned_educator_course_read(c.id)
  ) OR EXISTS (
    SELECT 1 FROM public.courses c
    WHERE c.program_id = p_program AND rpc_private.holder_program_workbook_read(c.id)
  )
$$;
```

Blocking prerequisites: `rpc_private.assigned_educator_course_read(uuid)`
and `rpc_private.holder_program_workbook_read(uuid)`, and behind them the
instructor-licensing and program-holder table sets (§2). SQL function
bodies are validated at CREATE time, so the current body cannot be created
in QA until those exist. Behavioral note: for an enrolled learner the two
forms agree except identity matching — M1 uses
`coalesce(e.user_id, e.student_id) = auth.uid()`; production uses the OR
form, which also matches a row where both columns are set and only one is
the caller. The Bookkeeping walk uses a normal single-identity enrollment,
so the staged form covers the run order's step 1.

### D2. `public.can_edit_digital_workbook(uuid)` — staged: S1 QA form

Current production form (`20261214130000`, verbatim):

```sql
CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.digital_workbooks w
    WHERE w.id = p_workbook_id AND (
      rpc_private.workbook_program_access(w.program_id)
      OR rpc_private.workbook_purchase_access(w.id)
      OR (SELECT rpc_private.workbook_admin_read())
    )
  )
$$;
```

Blocking prerequisite: `rpc_private.workbook_purchase_access(uuid)` (M2),
which reads the store tables (§2). The staged S1 form checks the full QA
enrollment gate (status, payment, approval, access window, no
revocation/cancellation/suspension/refund) directly against
`program_enrollments` — the same conditions the QA contract's own policies
use — so the write gate behaves correctly for the staged enrollment flow.

### D3. Policy `workbook_assigned_read` — staged: M1 form

M2 widened the USING clause to (verbatim):

```sql
USING(is_active AND (rpc_private.workbook_program_access(program_id) OR rpc_private.workbook_purchase_access(id) OR (SELECT rpc_private.workbook_admin_read())))
```

Blocked on the same store prerequisite as D2. The staged M1 form keeps the
enrollment and admin branches; only the store-purchase branch is missing.

### D4. `public.can_access_lesson(uuid,uuid)` — staged: S1 QA form

Production's form (latest definition located:
`20261118212718`) is educator/pacing based and calls
`rpc_private.can_access_lesson(uuid)`, whose definition was not located in
this sweep (§4). The S1 form is the QA contract's definition and is what
the staged QA policies use.

### D5. `lesson_progress` policies/triggers — staged: S1 QA set

Production carries tenant/partner RLS and two triggers (audit,
checkpoint-gate) from the amendment set listed in §1. They depend on the
unstaged support set in §2 and on production-only columns (§4), so they
are not staged. The staged S1 set is: service-role full access plus
owner-read for authenticated users.

### D6. Workbook tables vs. the S1 contract's workbook tables

Where S1 and production disagree, production (M1 + amendments) wins in
this package: composite primary key `(user_id, section_id)` on responses
(S1 uses a surrogate `id` plus a unique constraint), the answers-shape
CHECK and `version > 0` CHECK (absent in S1), `section_number > 0` CHECK
(absent in S1), `program_id` without ON DELETE CASCADE (S1 adds CASCADE),
and `pdf_storage_path` arriving by ALTER (S1 inlines it). S1's `qa_*`
workbook policies are likewise not staged; Part D carries the production
policy set.

---

## 4. What could NOT be derived from source (named, not guessed)

1. **Founding DDL for `public.course_lessons` (production).** No migration
   creates it. `00000000000000_baseline.sql` is an explicit no-op
   placeholder stating the schema (428 tables) was created manually via
   the Supabase dashboard before migrations were set up; every later
   migration only alters the table. The complete production column list is
   therefore not derivable from the repo. The package stages the repo's
   own QA-contract definition (S1) instead.
2. **Founding DDL for `public.lesson_progress` (production).** Same
   situation. The only `CREATE TABLE public.lesson_progress` in migrations
   (`20260707000001_critical_missing_tables.sql`) describes a different
   shape — `lesson_id` referencing `curriculum_lessons`, a
   `progress_percentage` column, no `course_id` — and is `IF NOT EXISTS`,
   so it never took effect on production. `20260513000001` creates
   `barber_lesson_progress` "mirroring" `lesson_progress` (with a TEXT
   `lesson_id` and no course FK), which attests a shape but is not the
   table's DDL. Amendments attest further production columns the QA form
   does not have (`tenant_id`, `enrollment_id`, `progress_percent`), but
   no complete founding column list exists in source. Package stages S1.
3. **`rpc_private.can_access_lesson(uuid)` definition.** Referenced by
   production `public.can_access_lesson(uuid,uuid)`; no CREATE statement
   for it was found in the migrations reviewed for this package.
4. **Founding DDL for `public.products`, `public.user_entitlements`,
   `public.store_orders`.** Needed only for the D2/D3 prerequisite
   (`workbook_purchase_access`); their store migrations were outside this
   package's source sweep and were not read, so no definitions are
   asserted here.
5. **Whether the QA project's staged subset has drifted from the Nov 19,
   2026 bootstrap files.** The QA-has list in §2 is verified against the
   repo's bootstrap files, not against the live QA database (this task was
   read-only derivation; no database was touched). The package guard plus
   the readback set in §6 are the check at apply time.

Derivable and confirmed, for the record: `save_digital_workbook_section`
was defined once (M1) and never amended — code search returns exactly one
defining file — so the staged body IS the current production body.
`workbook_admin_read` likewise has a single definition (M1).

---

## 5. Excluded items, with reasons

- All data: M2's products INSERTs, M3's path backfill UPDATE, M8's lesson
  backfill UPDATE, `20261209003000`'s section INSERT, S1's seed INSERTs,
  and the one-off data UPDATE in `20261224123000`. Schema only.
- M3's storage-bucket guard (storage prerequisite, not schema for the
  student flow).
- M8's editor machinery: private editor functions and triggers over
  `ultimate_course_builds` and other unstaged tables. Only its
  `course_lessons` status constraints are staged.
- S1's checkpoint-scores and video tables and its workbook tables/policies
  (superseded by the production workbook set; §3 D6).
- `20261210160500_protect_hvac_workbook_attempts.sql` (HVAC practical
  reviews; out of scope).

---

## 6. Readback query set (run twice, compare)

Run all five queries after applying the package (and after the post-commit
M7 validation step), save each output, run the whole set again, and
compare — e.g. hash the concatenated, ordered output (`md5sum`) both
times; the hashes must match. Any difference means the staged state moved
between runs and must be explained before the walk is dispatched.

Q1 — Columns for the five staged tables:

```sql
SELECT table_name, ordinal_position, column_name, data_type, udt_name,
       is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('course_lessons','lesson_progress','digital_workbooks',
                     'digital_workbook_sections','digital_workbook_responses')
ORDER BY table_name, ordinal_position;
```

Q2 — Constraints on the five staged tables:

```sql
SELECT conrelid::regclass::text AS table_name, conname, contype,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND conrelid::regclass::text IN ('course_lessons','lesson_progress',
    'digital_workbooks','digital_workbook_sections','digital_workbook_responses')
ORDER BY table_name, conname;
```

Expected, among others: `course_lessons_status_check` and
`course_lessons_editor_private` on `course_lessons`;
`digital_workbook_responses_answers_check` on responses (validated after
the M7 step); the composite primary key on responses.

Q3 — Function identity arguments:

```sql
SELECT n.nspname AS schema_name, p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE (n.nspname, p.proname) IN (
  ('public','save_digital_workbook_section'),
  ('public','can_edit_digital_workbook'),
  ('rpc_private','workbook_program_access'),
  ('rpc_private','workbook_admin_read'),
  ('rpc_private','guard_bookkeeping_workbook_self_check'))
ORDER BY schema_name, p.proname;
```

Expected identity arguments:

| Function | Expected `identity_arguments` |
|----------|-------------------------------|
| `public.save_digital_workbook_section` | `p_section_id uuid, p_answers jsonb, p_reviewed boolean, p_expected_version integer` |
| `public.can_edit_digital_workbook` | `p_workbook_id uuid` |
| `rpc_private.workbook_program_access` | `p_program uuid` |
| `rpc_private.workbook_admin_read` | *(empty)* |
| `rpc_private.guard_bookkeeping_workbook_self_check` | *(empty)* |

Q4 — RLS flags (all five must read `relrowsecurity = true`):

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('course_lessons','lesson_progress','digital_workbooks',
                  'digital_workbook_sections','digital_workbook_responses')
ORDER BY relname;
```

Q5 — Policies on the five staged tables:

```sql
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('course_lessons','lesson_progress','digital_workbooks',
                    'digital_workbook_sections','digital_workbook_responses')
ORDER BY tablename, policyname;
```

Expected policy names: `qa_course_lessons_service`,
`qa_course_lessons_enrolled_read` (course_lessons);
`qa_lesson_progress_service`, `qa_lesson_progress_owner` (lesson_progress);
`workbook_assigned_read` (digital_workbooks);
`workbook_section_assigned_read` (digital_workbook_sections);
`workbook_response_owner_read`, `workbook_response_owner_insert`,
`workbook_response_owner_update` (digital_workbook_responses).

---

## 7. Status

Applied to the isolated QA project (elevate-lms-qa /
isdgjcdabhxxozarmxta) on December 28, 2026, via the Supabase
Management API, after one transcription fix: the package's copy of
M6's self-check range pattern carried a spurious backslash
(`\+` followed by `\010000` in place of the source's `\+010000`),
which PostgreSQL rejects (42601) and which aborted the first apply
attempt inside the package transaction, leaving QA untouched. The
line now matches `20261210040500` byte for byte; no other line
differed from its source. The M7 post-commit validation step was
run separately, as ordered. The §6 readback set was then run twice
with identical output (md5 51bc8b352788fe9b398120071e36aac2 of the
concatenated ordered set): all five functions present with the
expected identity arguments, RLS enabled on all five tables, the
production workbook policy set present, and the expected
constraints (including the validated answers CHECK and the
composite responses primary key) in place. Against the pre-apply
readback, the application added three functions
(`workbook_program_access`, `workbook_admin_read`,
`guard_bookkeeping_workbook_self_check`), five policies, and three
constraints; table shapes were unchanged.

Still open, unchanged from §3: the production-parity deltas D1–D5
remain prerequisite-blocked exactly as registered there (store,
instructor-licensing, and program-holder object sets not staged in
QA; D4/D5 additionally depend on founding DDL that exists only in
the production database, §4). Workbook persistence for the student
flow the package stages is proven at the schema layer by the
readbacks above; the CI walk against the staged QA project is the
remaining end-to-end proof.
