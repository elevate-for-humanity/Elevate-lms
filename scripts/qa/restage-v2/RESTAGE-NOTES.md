# Restage Notes — QA Restage Package v2 (`qa-restage-v2.sql`)

Prepared December 28, 2026, for the student-view audit. Derivation
only: the package has NOT been applied to any database. Workbook
persistence remains UNPROVEN until the CI walk runs against the staged
QA project and the readbacks below are produced twice with matching
output.

## What v2 changes, and why

v1 (`qa-workbook-staging.sql`) staged `public.course_lessons` and
`public.lesson_progress` in the repo's QA-contract form (Source S1),
because at derivation time no production definition for either table
existed in the repo. The live production definitions have since been
read (December 28, 2026) and recorded as tracked migrations:

- P1 — `supabase/migrations/20261228160000_record_course_lessons_production_definition.sql`
- P2 — `supabase/migrations/20261228170000_record_lesson_progress_production_definition.sql`

v2 retires the S1 stand-ins for those two tables. Part A' stages
`course_lessons` from P1 and Part B' stages `lesson_progress` from P2,
in full production form, with one guard philosophy throughout:

> Land what QA can hold today, guard-skip the rest **by name**, and
> never alter a production definition to fit.

Concretely: foreign keys whose target table QA lacks are added only
when the target exists (a `to_regclass` condition added to P1's
`pg_constraint` guard); production policies and triggers are created
only when every function (`pg_proc` guard) and table (`to_regclass`
guard) they reference exists, with P1/P2's verbatim DROP + CREATE pair
run via `EXECUTE` inside the guard block. A guard-skipped object is
not dropped or forgotten — it lands automatically on a later run of
the same package once its dependency is staged. Every skip is listed
below with the missing dependency named.

Parts B–E (the workbook system) are carried over from v1 **verbatim**
— verified by diff: the v2 file's Part B header through `COMMIT;` is
byte-identical to v1's. The identity guard is likewise byte-identical
to v1's. The two `CREATE TABLE` statements in Parts A'/B' are
byte-identical to P1/P2's.

Two smaller changes from v1, both deliberate:

- **Prerequisite object staged:** `public.lesson_type` (enum), taken
  verbatim from its own repo definition
  (`20260402000006_canonical_curriculum.sql`, Source E1). Production's
  `course_lessons.lesson_type` column is text whose default keeps the
  expression `'lesson'::lesson_type`, so the type must exist before
  Part A' can create the table; QA did not hold it. This is a
  prerequisite object with its own recorded definition, not part of
  P1's recorded definition of the table.
- **`qa_lesson_progress_owner` is not restated.** v1 carried that
  S1 SELECT policy because the S1 contract's lesson_progress had no
  other owner read. In v2, production's own owner policies
  (`lesson_progress_own`, `lp_owner_select`, and the "Users can … own
  lesson progress" set) land on this run and cover that read, so the
  stand-in is retired with the rest of S1's Part A. The v1 QA service
  policy (`qa_lesson_progress_service`) **is** restated, per the
  package design, because the walk's server-side progress access runs
  through the service role.

## Land / guard-skip register

### `public.course_lessons` (Part A', from P1)

**Lands in current QA:**

- Table: all 72 columns, production types, defaults and ordinal order.
- Constraints (16 of 22): the primary key; both UNIQUE constraints
  (`uq_course_id_order_index_12`, `uq_course_id_slug_13`); all 9 CHECK
  constraints; and 4 foreign keys whose targets are staged —
  `course_lessons_course_id_fkey` (→ `public.courses`),
  `course_lessons_compliance_profile_key_fkey` (→ `public.compliance_profiles`),
  `course_lessons_org_id_fkey` (→ `public.organizations`),
  `course_lessons_published_by_fkey` (→ `auth.users`).
- Indexes: all 20 (17 standalone `CREATE INDEX` statements; the other
  3 are created by the primary key and the two UNIQUE constraints,
  exactly as P1 arranges them).
- RLS: enabled, not forced — as production.
- Policies (6 of 13 production policies): `course_lessons_admin_read`,
  `holder_master_delete_denied`, `holder_master_insert_denied`,
  `holder_master_update_denied`, `require_privileged_aal2`,
  `service_role_all`. Their only references are the auth helpers,
  `public.profiles` (staged), and
  `security_private.privileged_session_mfa_satisfied()` (staged).
- Retained QA objects from v1 (Source S1): the
  `private.can_access_course_lesson(uuid,uuid)` helper, the S1 form of
  `public.can_access_lesson(uuid,uuid)` (production form still a named
  prerequisite — STAGING-NOTES.md delta D4), and the policies
  `qa_course_lessons_service` and `qa_course_lessons_enrolled_read`,
  plus the v1 access grants (`SELECT` to authenticated, `ALL` to
  service_role; the December 28 production read captured definitions,
  not grants — see AUTHORING-NOTES.md on the same point for the
  function ACL).

**Guard-skips in current QA (lands automatically once the named
dependency is staged):**

| Object | Missing dependency |
|---|---|
| FK `course_lessons_module_id_fkey` | table `public.course_modules` |
| FK `course_lessons_media_asset_id_fkey` | table `public.media_assets` |
| FK `course_lessons_previous_version_fk` | table `public.course_lesson_versions` |
| FK `course_lessons_required_skill_id_fkey` | table `public.apprentice_skills` |
| FK `course_lessons_rubric_id_fkey` | table `public.rubrics` |
| FK `course_lessons_video_job_id_fkey` | table `public.video_jobs` |
| Policy `course_lessons_authenticated_read` | table `public.course_modules` |
| Policy `course_lessons_instructor_read` | table `public.program_instructors` |
| Policy `course_lessons_org_read` | table `public.organization_users` |
| Policy `course_lessons_organization_authors` | table `public.organization_users` |
| Policy `holder_lesson_enrollment_required` | functions `rpc_private.assigned_educator_lesson_read`, `rpc_private.holder_program_lesson_read` (guard also requires table `public.course_enrollments`, which the policy reads) |
| Policy `paced_lesson_select` | functions `rpc_private.assigned_educator_lesson_read`, `rpc_private.holder_program_lesson_read`, `rpc_private.paced_lesson_access` |
| Policy `progressive_lesson_enrolled_read` | function `rpc_private.progressive_course_visible` |
| Trigger `guard_instructor_content` | function `private.guard_instructor_content()` |
| Trigger `guard_lesson_locked_status` | function `guard_lesson_locked_status()` (guarded on the public-schema function of that name) |
| Trigger `guard_lesson_locked_status_update` | function `public.guard_lesson_locked_status()` |
| Trigger `lesson_versioning` | function `public.track_lesson_version()` |
| Trigger `require_course_lesson_approval` | function `public.require_lesson_approval()` |
| Trigger `set_course_lesson_order_index` | function `public.set_course_lesson_order_index()` |
| Trigger `trg_audit_admin_course_lesson_insert` | function `public.audit_admin_action_insert()` |
| Trigger `trg_audit_admin_course_lesson_update` | function `public.audit_admin_action_update()` |
| Trigger `trg_course_lessons_updated_at` | function `public.update_updated_at_column()` |
| Trigger `trg_guard_lesson_publish` | function `public.guard_lesson_publish()` |
| Trigger `trg_video_generation` | function `public.trg_video_generation()` |

### `public.lesson_progress` (Part B', from P2)

**Lands in current QA:**

- Table: all 21 surviving columns in production ordinal order
  (production ordinals 16 and 21 are gaps — dropped columns).
- Constraints: all 7 — the primary key;
  `lesson_progress_enrollment_fk` (→ `public.program_enrollments`),
  `lesson_progress_program_id_fkey` (→ `public.programs`),
  `lesson_progress_tenant_id_fkey` (→ `public.tenants`),
  `lesson_progress_user_id_fkey` (→ `public.profiles`),
  `lesson_progress_user_id_lesson_id_key` (UNIQUE), and
  `lesson_progress_tenant_id_not_null` (CHECK). Every FK target is
  staged, so no target guard applies here.
- Indexes: all 11 (the primary key index plus 10 standalone).
- RLS: enabled **and FORCED** — as production. (This changes v1's
  expectation for this table; see the readback set below.)
- Policies (9 of 20 production policies): "Users can insert own
  lesson progress", "Users can update own lesson progress", "Users
  can view own lesson progress", `lesson_progress_own`,
  `lp_owner_delete`, `lp_owner_select`, `require_privileged_aal2`,
  `students_update_own_progress`, `students_write_own_progress`.
  These reference only `auth.uid()` or the staged MFA helper.
- Retained QA object from v1: the `qa_lesson_progress_service`
  policy, plus the v1 access grants (same basis as course_lessons).

**Guard-skips in current QA:**

| Object | Missing dependency |
|---|---|
| Policy `lesson_progress_admin_delete` | functions `rpc_private.is_super_admin()`, `rpc_private.is_admin()`, `rpc_private.get_current_tenant_id()` |
| Policy `lesson_progress_admin_insert` | same three rpc_private helpers |
| Policy `lesson_progress_admin_read` | function `is_instructor()` (guarded on the public-schema function of that name) |
| Policy `lesson_progress_admin_update` | same three rpc_private helpers |
| Policy `lesson_progress_partner_read` | function `rpc_private.get_current_tenant_id()`; tables `public.apprentice_placements`, `public.apprentices` |
| Policy `lp_admin_select` | functions `rpc_private.is_admin()`, `rpc_private.get_current_tenant_id()` |
| Policy `lp_owner_insert` | function `rpc_private.get_current_tenant_id()` (referenced by its WITH CHECK) |
| Policy `lp_owner_update` | function `rpc_private.get_current_tenant_id()` (referenced by its WITH CHECK) |
| Policy `lp_super_admin_select` | function `rpc_private.is_super_admin()` |
| Policy `paced_progress_insert` | function `rpc_private.paced_lesson_access()` |
| Policy `paced_progress_update` | function `rpc_private.paced_lesson_access()` |
| Trigger `guard_paced_completion` | function `public.guard_paced_completion()` |
| Trigger `protect_tenant_id` | function `public.protect_tenant_id()` |
| Trigger `set_tenant_id_on_insert` | function `public.set_tenant_id_on_insert()` |
| Trigger `trg_audit_admin_lesson_progress_override` | function `public.audit_admin_action_update()` |
| Trigger `trg_auto_tenant_lesson_progress` | function `public.auto_populate_tenant_id()` |
| Trigger `trg_enforce_progressive_completion` | function `public.enforce_progressive_completion()` |
| Trigger `trg_lesson_complete_unlock` | function `public.on_lesson_complete()` |
| Trigger `trg_maybe_issue_certificate_after_lesson_progress` | function `public.maybe_issue_certificate()` |
| Trigger `trg_sync_enrollment_progress` | function `public.sync_enrollment_progress()` |
| Trigger `trg_validate_lesson_progress` | function `public.validate_lesson_progress()` |

### Workbook system (Parts B–E, carried verbatim from v1)

Unchanged from v1 in every particular: the three workbook tables and
the `pdf_storage_path` column; `rpc_private.workbook_program_access`
(M1 enrollment form), `rpc_private.workbook_admin_read` (M1),
`public.can_edit_digital_workbook` (S1 form),
`public.save_digital_workbook_section` (M1, current production form);
RLS, grants and the four workbook policies in their staged forms; the
Bookkeeping self-check constraint swap, guard function and trigger
(M6); and the responses → sections FK re-assertion (M9). The
production-delta register for the workbook helpers (STAGING-NOTES.md
§3) still stands: the current production bodies of
`workbook_program_access` and `can_edit_digital_workbook`, and the M2
widening of `workbook_assigned_read`, remain prerequisites on the
store tables and the instructor/holder helper sets, none of which
this package stages.

One reference updates itself: `digital_workbook_sections.lesson_id`
now references the Part A' production-form `course_lessons` table.
The FK statement is unchanged from v1.

### Deliberately not in this package

- **Store tables** (`public.products`, `public.user_entitlements`,
  `public.store_orders`) and **`rpc_private.can_access_lesson(uuid,uuid)`**:
  their production-definition migrations now exist on main
  (`20261228180000_record_store_tables_production_definition.sql`,
  `20261228190000_record_can_access_lesson_function.sql`), but the
  Bookkeeping walk does not exercise them. Staging them in QA is a
  separate later pass. (Their absence is also why the workbook
  helpers above stay in their v1 staged forms.)
- **Production trigger and policy helper functions** for
  course_lessons / lesson_progress (the rpc_private tenant/admin
  helpers, `paced_lesson_access`, the educator/holder readers,
  `progressive_course_visible`, and all 21 trigger functions): not
  staged. The guard pattern leaves the door open — stage a helper
  and every dependent object in the register above lands on the
  next run of this package, with no edit to the package.
- Everything v1 excluded (STAGING-NOTES.md §5): all data and seeds,
  the M3 storage-bucket guard and backfill, the M8 editor-release
  machinery beyond its (now P1-subsumed) status CHECK, and the
  instructor/holder branches of the workbook access helpers.

## Readback expectations (run twice, compare)

Run all six queries after applying the package (and after the
post-commit M7 validation step), save each output, run the whole set
again, and compare — for example, hash the concatenated, ordered
output (`md5sum`) both times; the hashes must match. Any difference
means the staged state moved between runs and must be explained
before the walk is dispatched. Queries Q1–Q5 are the v1 set
(STAGING-NOTES.md §6) with extended expectations; Q3 is extended to
cover the retained QA helpers, and Q6 is new in v2.

Q1 — Columns for the five staged tables (query unchanged from v1):

```sql
SELECT table_name, ordinal_position, column_name, data_type, udt_name,
       is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('course_lessons','lesson_progress','digital_workbooks',
                     'digital_workbook_sections','digital_workbook_responses')
ORDER BY table_name, ordinal_position;
```

Expected row counts per table — **115 rows total**:

| Table | Columns | Note |
|---|---|---|
| `course_lessons` | **72** | production ordinal order; `lesson_type` reads data_type `text` with default `'lesson'::lesson_type` |
| `lesson_progress` | **21** | surviving columns only; production ordinals 16 and 21 do not exist |
| `digital_workbooks` | 8 | 7 founding columns + `pdf_storage_path` (M3) |
| `digital_workbook_sections` | 8 | as v1 |
| `digital_workbook_responses` | 6 | as v1 |

Q2 — Constraints on the five staged tables (query unchanged from v1):

```sql
SELECT conrelid::regclass::text AS table_name, conname, contype,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND conrelid::regclass::text IN ('course_lessons','lesson_progress',
    'digital_workbooks','digital_workbook_sections','digital_workbook_responses')
ORDER BY table_name, conname;
```

Expected counts and key entries:

| Table | Constraints | Expected |
|---|---|---|
| `course_lessons` | **16** | primary key; `uq_course_id_order_index_12`; `uq_course_id_slug_13`; all 9 CHECKs (including `course_lessons_status_check` and `course_lessons_editor_private`); FKs `course_lessons_course_id_fkey`, `course_lessons_compliance_profile_key_fkey`, `course_lessons_org_id_fkey`, `course_lessons_published_by_fkey`. **Expected absent** (target-guarded, named in the register above): `course_lessons_module_id_fkey`, `course_lessons_media_asset_id_fkey`, `course_lessons_previous_version_fk`, `course_lessons_required_skill_id_fkey`, `course_lessons_rubric_id_fkey`, `course_lessons_video_job_id_fkey`. Their absence is correct only while their target tables are unstaged; if a target has since been staged, the FK must be present and its absence is a failure. |
| `lesson_progress` | **7** | primary key; all 4 FKs (`lesson_progress_enrollment_fk`, `lesson_progress_program_id_fkey`, `lesson_progress_tenant_id_fkey`, `lesson_progress_user_id_fkey`); `lesson_progress_user_id_lesson_id_key`; `lesson_progress_tenant_id_not_null` |
| `digital_workbooks` | 3 | primary key; `digital_workbooks_slug_key` (unique); `digital_workbooks_program_id_fkey` |
| `digital_workbook_sections` | 6 | primary key; the (workbook_id, section_number) unique; both FKs; both CHECKs |
| `digital_workbook_responses` | 5 | composite primary key; both FKs; the version CHECK; `digital_workbook_responses_answers_check` in its M6 form (validated after the M7 step) |

Q3 — Function identity arguments (v1 query, extended with the two
retained QA lesson-access helpers):

```sql
SELECT n.nspname AS schema_name, p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE (n.nspname, p.proname) IN (
  ('public','save_digital_workbook_section'),
  ('public','can_edit_digital_workbook'),
  ('public','can_access_lesson'),
  ('private','can_access_course_lesson'),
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
| `public.can_access_lesson` | `p_user_id uuid, p_lesson_id uuid` |
| `private.can_access_course_lesson` | `p_course_id uuid, p_lesson_id uuid` |
| `rpc_private.workbook_program_access` | `p_program uuid` |
| `rpc_private.workbook_admin_read` | *(empty)* |
| `rpc_private.guard_bookkeeping_workbook_self_check` | *(empty)* |

Q4 — RLS flags (query unchanged from v1):

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('course_lessons','lesson_progress','digital_workbooks',
                  'digital_workbook_sections','digital_workbook_responses')
ORDER BY relname;
```

Expected: `relrowsecurity = true` on all five; `relforcerowsecurity`
**true for `lesson_progress`** (production forces RLS on this table —
this replaces v1's expectation) and false for the other four.

Q5 — Policies on the five staged tables (query unchanged from v1):

```sql
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('course_lessons','lesson_progress','digital_workbooks',
                    'digital_workbook_sections','digital_workbook_responses')
ORDER BY tablename, policyname;
```

Expected policy names:

- `course_lessons` (**8**): `course_lessons_admin_read`,
  `holder_master_delete_denied`, `holder_master_insert_denied`,
  `holder_master_update_denied`, `qa_course_lessons_enrolled_read`,
  `qa_course_lessons_service`, `require_privileged_aal2`,
  `service_role_all`. **Expected absent** (dependency-guarded, named
  in the register): `course_lessons_authenticated_read`,
  `course_lessons_instructor_read`, `course_lessons_org_read`,
  `course_lessons_organization_authors`,
  `holder_lesson_enrollment_required`, `paced_lesson_select`,
  `progressive_lesson_enrolled_read`.
- `lesson_progress` (**10**): "Users can insert own lesson progress",
  "Users can update own lesson progress", "Users can view own lesson
  progress", `lesson_progress_own`, `lp_owner_delete`,
  `lp_owner_select`, `qa_lesson_progress_service`,
  `require_privileged_aal2`, `students_update_own_progress`,
  `students_write_own_progress`. **Expected absent**
  (dependency-guarded, named in the register):
  `lesson_progress_admin_delete`, `lesson_progress_admin_insert`,
  `lesson_progress_admin_read`, `lesson_progress_admin_update`,
  `lesson_progress_partner_read`, `lp_admin_select`,
  `lp_owner_insert`, `lp_owner_update`, `lp_super_admin_select`,
  `paced_progress_insert`, `paced_progress_update`. Note
  `qa_lesson_progress_owner` (a v1 expectation) is **no longer
  expected** — retired, per the change note above.
- `digital_workbooks` (1): `workbook_assigned_read`.
- `digital_workbook_sections` (1): `workbook_section_assigned_read`.
- `digital_workbook_responses` (3): `workbook_response_owner_read`,
  `workbook_response_owner_insert`, `workbook_response_owner_update`.

As with the Q2 foreign keys: an "expected absent" entry is correct
only while its named dependency is unstaged. If a dependency has been
staged since, the object must be present, and its absence is a
failure to explain, not a pass.

Q6 — Indexes and triggers on the two restaged tables (new in v2):

```sql
SELECT tablename, indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('course_lessons','lesson_progress')
ORDER BY tablename, indexname;

SELECT event_object_table AS table_name, trigger_name
FROM information_schema.triggers
WHERE event_object_schema = 'public'
  AND event_object_table IN ('course_lessons','lesson_progress')
ORDER BY table_name, trigger_name;
```

Expected: **20** index rows for `course_lessons` and **11** for
`lesson_progress` (primary key and unique indexes included, as
`pg_indexes` reports them). Expected trigger rows: **zero** for both
tables — every production trigger on them is dependency-guarded and
its function is unstaged. Any trigger row here means a function was
staged out of band and the corresponding guard landed the trigger;
that is explainable, but it must be explained, and the register above
updated, before the walk.

## What the walk still needs beyond schema (not built here)

This package is schema only. Before the Bookkeeping walk can run
against the staged QA project, the following remain outstanding.
They are stated here so the gap is on record; none of them is built
or applied by this package.

**Fixtures (data the walk exercises; all QA-side, none copied from
production rows):**

- A QA learner: an `auth.users` account for the walk, a matching
  `public.profiles` row, and a `public.program_enrollments` row for
  the Bookkeeping program that satisfies the staged access gates in
  full — status in the accepted set, `payment_status` paid or
  paid_in_full, `approved_at` / `approved_by` /
  `access_granted_at` set, `access_status` active or granted, and no
  revoked / canceled / suspended / refunded timestamps. The workbook
  gates (`can_edit_digital_workbook`,
  `private.can_access_course_lesson`, `workbook_program_access`) all
  read exactly these fields; a fixture that skips any one of them
  tests the gate, not the walk.
- The Bookkeeping course as the walk meets it: a `public.courses` row
  for the program, `public.course_lessons` rows for the lessons the
  walk opens (published, in the Part A' production shape), the
  `public.digital_workbooks` row for slug
  `intuit-bookkeeping-guided-practice` tied to the program, and its
  `public.digital_workbook_sections` rows — including the sections
  the self-check guard restricts to that workbook, with `lesson_id`
  links where the walk follows them.
- A tenant context for `lesson_progress`: because the production
  table carries the `tenant_id IS NOT NULL` check and a tenant
  foreign key, any progress row the walk writes needs a staged
  `public.tenants` row and a `program_enrollments` row whose ID the
  progress row's `enrollment_id` can reference. (The triggers that
  populate and protect `tenant_id` in production are guard-skipped
  here, so the fixture and the app write path carry that value
  explicitly.)

**Serving (how the walk reaches the staged schema):**

- An LMS build/deploy pointed at the isolated QA project — the QA
  project's URL and keys in place of the production ones — so the
  student surface the walk drives is reading and writing the staged
  schema, not production's. Nothing in this package configures or
  deploys that build.
- The walk harness itself (the isolated-QA browser suite this
  staging serves) run against that build, with the post-commit M7
  validation step executed and the readback set above produced
  twice, matching, before the walk's results are read as evidence
  about the workbook system.

## Status

Derivation only. The package has NOT been applied to any database,
and workbook persistence remains UNPROVEN until the CI walk runs
against the staged QA project and the readbacks above are produced
twice with matching output.
