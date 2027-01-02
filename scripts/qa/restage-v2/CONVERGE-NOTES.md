# CONVERGE NOTES — qa-converge-v3.sql

Companion to [qa-converge-v3.sql](sandbox://workspace/student-view-audit-20261227/qa-staging/qa-converge-v3.sql).
Derived December 28, 2026, from qa-restage-v2.sql (targets),
PRODUCTION-DUMP-20261228.md (production truth; fingerprints
beea011e415f2fdd2956e2dc81d2bb9a / b023ced59a3f028f0bb677f59d87cd65),
RESTAGE-NOTES.md (baselines adjusted below), and QA live readbacks
R1–R12 (QA's actual state). **Nothing in this package has been
applied anywhere.** Run order: qa-converge-v3.sql → qa-restage-v2.sql
chunks 3–12 → the M7 post-commit validation step at the end of
qa-restage-v2.sql → readbacks (adjusted set at the bottom of this
file) twice, compared.

## Why this package exists

qa-restage-v2.sql assumed its five target tables did not exist in QA.
R1–R12 proved all five exist in earlier forms. Restage chunks 1–2
landed the identity guard, the schemas and the `public.lesson_type`
enum (the course_lessons CREATE TABLE was a no-op); chunk 3 failed
because QA's 24-column course_lessons has no `compliance_profile_key`.
This package converges the existing tables' columns to the restage
targets; the restage chunks then land constraints, indexes, policies
and functions against the converged tables, unchanged.

## Per-table diffs

### public.course_lessons — QA 24 columns → production 72 (P1 / dump)

Shared columns that CHANGE (10 of QA's 24; the other 14 — id,
course_id, module_id, slug, title, content, video_url, scenario_prompt,
activity_type, content_json, is_required, is_published, status,
created_at, updated_at, resources — already match production exactly
and are untouched):

| Column | QA current (R2) | Production target (P1; dump #) | Statement |
|---|---|---|---|
| key_terms | jsonb NOT NULL DEFAULT '[]'::jsonb | text NULL, no default (#18) | CL-3: DROP DEFAULT; TYPE text USING key_terms::text; DROP NOT NULL |
| duration_minutes | integer NOT NULL DEFAULT 0 | integer NULL, no default (#23) | CL-4 DROP NOT NULL; CL-5 DROP DEFAULT |
| learning_objectives | jsonb NOT NULL DEFAULT '[]' | jsonb NULL, no default (#37) | CL-4 DROP NOT NULL; CL-5 DROP DEFAULT |
| quiz_questions | jsonb NOT NULL DEFAULT '[]' | jsonb NULL, no default (#11) | CL-4 DROP NOT NULL; CL-5 DROP DEFAULT |
| passing_score | integer NOT NULL DEFAULT 80 | integer NULL, no default (#10) | CL-4 DROP NOT NULL; CL-5 DROP DEFAULT |
| activities | jsonb NOT NULL DEFAULT '[]' | jsonb NULL, no default (#25) | CL-4 DROP NOT NULL; CL-5 DROP DEFAULT |
| order_index | integer NOT NULL DEFAULT 1 | integer NOT NULL, no default (#9) | CL-5 DROP DEFAULT only — NOT NULL is production's, kept |
| lesson_type | text NOT NULL DEFAULT 'lesson'::text | text NOT NULL DEFAULT 'lesson'::lesson_type (#8) | CL-5 SET DEFAULT 'lesson'::lesson_type |
| status_check (constraint) | CHECK status IN ('draft','published','archived') (R11) | adds 'in_production' (P1) | CL-6: definition-guarded drop + re-add |

Columns ADDED (48, statements CL-1 nullable / CL-2 NOT NULL — every
NOT NULL addition carries its production default, verified per
column, so QA's 1 row takes the default; **no missing column is
NOT NULL without a default**):

legacy_lesson_id uuid · partner_exam_code text · legacy_curriculum_id
text · video_config jsonb · rendered_html text · generator_prompt
text · last_generated_at timestamptz · domain_key text ·
required_skill_id uuid · competency_checks jsonb · instructor_notes
text · unlock_rule text · required_artifacts text[] DEFAULT
'{}'::text[] · rubric_id uuid · script_text text · published_at
timestamptz · published_by uuid · previous_version_id uuid · org_id
uuid · media_asset_id uuid · script text · bullet_points jsonb
DEFAULT '[]'::jsonb · duration_seconds integer · scene_data jsonb ·
video_job_id uuid · video_error text · video_generated_at
timestamptz · hour_category text · evidence_type text ·
delivery_method text · instructor_requirement jsonb ·
minimum_seat_time_minutes integer · compliance_profile_key text ·
media_verified_at timestamptz (CL-1, 34) · generation_status text NOT
NULL DEFAULT 'queued' · locked boolean NOT NULL DEFAULT false ·
ai_generated boolean NOT NULL DEFAULT false · approved boolean NOT
NULL DEFAULT false · required_reps integer NOT NULL DEFAULT 1 ·
requires_verification boolean NOT NULL DEFAULT true ·
practical_required boolean NOT NULL DEFAULT false · version integer
NOT NULL DEFAULT 1 · video_status text NOT NULL DEFAULT 'pending' ·
requires_instructor_signoff boolean NOT NULL DEFAULT false ·
fieldwork_eligible boolean NOT NULL DEFAULT false · media_origin
text NOT NULL DEFAULT 'none' · media_quality_status text NOT NULL
DEFAULT 'unverified' · media_quality_evidence jsonb NOT NULL DEFAULT
'{}'::jsonb (CL-2, 14).

Statement count (Section CL): 6 top-level statements (2 grouped
ADD COLUMN ALTERs covering 48 column adds, 1 combined key_terms
ALTER, 1 nullability ALTER, 1 defaults ALTER, 1 status_check DO
block).

### public.lesson_progress — QA 15 columns → production 21 (P2 / dump)

| Column | QA current (R4) | Production target (P2; dump #) | Statement |
|---|---|---|---|
| user_id | uuid NOT NULL | uuid NULL (#2) | LP-2 DROP NOT NULL |
| completed | boolean NOT NULL DEFAULT false | boolean NULL DEFAULT false (#5) | LP-2 DROP NOT NULL |
| created_at | timestamptz NOT NULL DEFAULT now() | timestamptz NULL DEFAULT now() (#9) | LP-2 DROP NOT NULL |
| enrollment_id | uuid NULL | uuid NOT NULL (#11) | LP-3 gated SET NOT NULL (R12 pre-verified 0 NULLs / 147 rows; gate re-counts at apply time and raises with the count) |
| user_id FK | → auth.users CASCADE (R9/R11) | → public.profiles(id) ON DELETE CASCADE (P2) | LP-4 gated, target-aware re-point (gate counts user_ids with no profiles row; raises with the count) |
| RLS forced | enabled, not forced (R10) | enabled AND FORCED | LP-5 FORCE ROW LEVEL SECURITY |

Columns ADDED (6, statement LP-1, all production-nullable):
last_position_seconds integer DEFAULT 0 · course_slug text ·
last_position text · engagement_verified boolean DEFAULT false ·
engagement_verified_by uuid · engagement_verified_at timestamptz.

All other shared columns (id, course_id, lesson_id, completed_at,
time_spent_seconds, updated_at, tenant_id, program_id,
progress_percent, progress_seconds, last_watched) already match
production in type, nullability and default — untouched.

Statement count (Section LP): 5 (1 grouped ADD COLUMN ALTER, 1
nullability ALTER, 1 gate DO, 1 FK re-point DO, 1 FORCE RLS ALTER).

### public.digital_workbooks — QA 9 columns → package form 8 + 1 kept extra (M1 + M3)

| Item | QA current (R6) | Package target (Part B) | Statement |
|---|---|---|---|
| program_id | uuid NULL | uuid NOT NULL (M1) | WB-1 gated SET NOT NULL (2 rows; NULL count not pre-verified — gate raises with the count) |
| created_at | timestamptz NOT NULL DEFAULT now() | not in M1/M3 form | KEPT EXTRA — not dropped (see divergences) |
| program_id FK | ON DELETE SET NULL (R9) | M1 inline REFERENCES, no action (NO ACTION) | KEPT DIVERGENCE — not touched (see divergences) |

All other columns (id, slug, title, cover_image, is_active,
source_library_id, pdf_storage_path) match the package form.
Statement count (Section WB): 1 gated DO block.

### public.digital_workbook_sections — QA 8 columns → package form 8 (M1)

| Item | QA current (R6) | Package target (Part B) | Statement |
|---|---|---|---|
| unit | text NULL | text NOT NULL (M1) | WS-1 gated SET NOT NULL (59 rows) |
| pdf_page | integer NULL | integer NOT NULL (M1) | WS-2 gated SET NOT NULL (59 rows) |
| prompts | jsonb NOT NULL DEFAULT '[]'::jsonb | jsonb NOT NULL, no default (M1) | WS-3 DROP DEFAULT |
| section_number CHECK | absent (R9) | CHECK (section_number > 0), inline in M1 | NOT ADDED — named divergence (below) |
| prompts CHECK | absent (R9) | CHECK (jsonb_typeof = 'array' AND length = 3), inline in M1 | NOT ADDED — named divergence (below) |
| workbook_id / lesson_id FKs | ON DELETE CASCADE (R9) | M1 bare REFERENCES (NO ACTION) | KEPT DIVERGENCE — not touched |

Statement count (Section WS): 3 (2 gated DO blocks, 1 ALTER).

### public.digital_workbook_responses — QA 7 columns → package form 6 + 3 kept extras (M1)

| Item | QA current (R6) | Package target (Part B) | Statement |
|---|---|---|---|
| reviewed | ABSENT | boolean NOT NULL DEFAULT false (M1) | WR-1 ADD COLUMN |
| version | ABSENT | integer NOT NULL DEFAULT 1 CHECK (version > 0) (M1) | WR-2 ADD COLUMN (inline CHECK → `digital_workbook_responses_version_check`) |
| id | uuid PK (R9) | production PK is composite (user_id, section_id); no id column | KEPT EXTRA + PK DIVERGENCE (below) |
| workbook_id | uuid NOT NULL | not in M1 form | KEPT EXTRA |
| created_at | timestamptz NOT NULL DEFAULT now() | not in M1 form | KEPT EXTRA |
| section_id FK | ON DELETE CASCADE (R9) | M1 bare REFERENCES (NO ACTION); M9 re-asserts RESTRICT NOT VALID if absent | KEPT DIVERGENCE — not touched |
| answers CHECK | CHECK (jsonb_typeof(answers) = 'object') (R11) | M6 self-check form | NOT TOUCHED here — restage Part E swaps it when chunks resume, per the brief |

reviewed and version are load-bearing, not cosmetic: restage Part
C's `public.save_digital_workbook_section` INSERTs `reviewed` and
UPDATEs `version` — against QA's current table the staged RPC fails
on its first call. QA has 0 rows here (R7), so both adds validate
trivially. The (user_id, section_id) UNIQUE QA already holds (R9) is
what the RPC's ON CONFLICT targets, so the kept id PK does not block
the walk; the composite-PK difference is recorded below, not silently
adopted or silently ignored.

Statement count (Section WR): 2 ALTERs. Package total: 17 top-level
convergence statements + the identity guard, inside one transaction.

## Deviations from the brief's premises (named, with the source that wins)

1. **Q1 total is 119, not 117.** The brief computed responses = 7
   (QA's current count) on the premise that the package form differs
   only by the workbook_id extra. The package form (Part B, M1) has
   6 columns, but they are NOT QA's 7 minus workbook_id: QA lacks
   `reviewed` and `version`, which Part C's save RPC writes. Source-
   true totals: course_lessons 72, lesson_progress 21,
   digital_workbooks 9, digital_workbook_sections 8,
   digital_workbook_responses **9** = **119**.
2. **course_lessons.activities** also needs DROP NOT NULL + DROP
   DEFAULT (production: jsonb NULL, no default — dump #25). The
   brief's six-column list missed it; verified against P1/dump.
3. **order_index keeps NOT NULL** — production has it NOT NULL (dump
   #9); only its DEFAULT 1 drops. (The brief listed it among DROP
   NOT NULL candidates "to verify"; verification says no.)
4. **lesson_progress.user_id / completed / created_at** need DROP
   NOT NULL (production nullable — P2; dump #2/#5/#9). The brief
   named only the enrollment_id SET NOT NULL for this table.
5. **digital_workbook_sections.unit / pdf_page** are nullable in QA
   but NOT NULL in M1 — the brief called sections an exact match;
   R6's nullability flags say otherwise. Both are converged (gated).
6. **public.course_modules EXISTS in QA** (R1; 0 rows, R7). Two
   restage expectations flip from skip to land: the target-guarded
   `course_lessons_module_id_fkey` (Q2) and the dependency-guarded
   `course_lessons_authenticated_read` policy (Q5). Adjusted below.

## Kept extras and kept divergences (named; nothing silently left)

- **Kept extra columns** (QA holds them, production's recorded form
  does not; never dropped): `digital_workbooks.created_at`;
  `digital_workbook_responses.id`, `.workbook_id`, `.created_at`.
- **Duplicate constraints that will coexist after restage chunks:**
  course_lessons — QA's `course_lessons_course_id_slug_key` UNIQUE
  (course_id, slug) alongside production's `uq_course_id_slug_13`
  (same definition; chunk 3 adds by name). lesson_progress — QA's
  `lesson_progress_enrollment_id_fkey` alongside production's
  `lesson_progress_enrollment_fk` (same columns/target/action), and
  QA's `lesson_progress_user_id_course_id_lesson_id_key` UNIQUE
  (user_id, course_id, lesson_id) alongside production's
  `lesson_progress_user_id_lesson_id_key` (user_id, lesson_id).
- **QA-only FKs on lesson_progress** with no production counterpart:
  `lesson_progress_course_id_fkey` (→ courses) and
  `lesson_progress_lesson_id_fkey` (→ course_lessons). Kept; the
  walk's writes satisfy them (its lessons are the converged
  course_lessons rows and its course is staged).
- **FK delete-action divergences kept** (definitions differ from the
  package form; re-pointing FK actions was ordered only for
  lesson_progress_user_id_fkey): workbooks.program_id SET NULL vs M1
  NO ACTION; sections.workbook_id CASCADE vs NO ACTION;
  sections.lesson_id CASCADE vs NO ACTION; responses.section_id
  CASCADE vs NO ACTION (M9's guarded re-assertion no-ops because an
  FK on section_id exists).
- **Responses primary key**: QA's PK on id kept; production's
  composite (user_id, section_id) PK not adopted. Uniqueness on
  (user_id, section_id) is enforced by QA's existing UNIQUE, which is
  the constraint the save RPC's ON CONFLICT (user_id, section_id)
  requires. Changing a PK was outside the brief's enumerated
  constraint work.
- **Sections CHECKs not added**: M1's `section_number > 0` and
  prompts-shape (array of exactly 3) CHECKs are absent in QA. This
  package's workbook scope per the brief is columns / types /
  defaults / nullability, and the prompts CHECK cannot be verified
  against QA's 59 existing rows from files — QA's own prompts default
  ('[]') suggests rows may hold arrays the production CHECK would
  reject, and an unguarded ADD would abort the whole convergence
  transaction on row data nobody has read. Recommended follow-up:
  a readback counting sections rows violating each CHECK, then a
  small gated add (the same DO-gate pattern as LP-3) once both
  counts read zero — or a decision to leave QA's sections CHECK-less,
  recorded here either way.
- **Apply-time risk in restage Part B' (not this package)**:
  `lesson_progress_tenant_id_not_null` CHECK (tenant_id IS NOT NULL)
  is added by restage chunk for Part B' and validates all 147 QA
  rows. No readback in R1–R12 reports the NULL count for tenant_id.
  If any row has tenant_id NULL, that chunk fails on validation.
  Convergence cannot remediate this without writing data (forbidden
  here and unnecessary in production, where the staged tenant
  triggers — guard-skipped in QA — populate the column). If the
  chunk fails on this constraint, the fix is a fixture decision,
  not a schema change; it is named here so the failure, if it
  comes, is already explained.
- **Gate aborts**: LP-3, LP-4, WB-1, WS-1, WS-2 raise (rolling back
  this package's whole transaction — nothing partially converges) if
  their apply-time counts are nonzero. LP-3/LP-4 counts were
  pre-verified or are structurally expected to pass (R12: 0 NULL
  enrollment_ids; the 147 rows belong to QA personas whose profiles
  the Nov 19 core stage created). WB-1/WS-1/WS-2 counts were not
  pre-verified; a raise there names the table, column and count.

## Adjusted readback expectations (Q1–Q6, after converge + restage chunks 3–12 + M7)

Queries unchanged from RESTAGE-NOTES.md; run the set twice and
compare, exactly as RESTAGE-NOTES.md prescribes. Only the
expectations change:

**Q1 — columns: 119 rows total** (was 115): course_lessons **72** ·
lesson_progress **21** · digital_workbooks **9** (8 package + kept
extra `created_at`) · digital_workbook_sections **8** ·
digital_workbook_responses **9** (6 package + kept extras `id`,
`workbook_id`, `created_at`). Ordinal positions of the added
course_lessons / lesson_progress columns will sit after QA's
existing columns, not at production's ordinal positions — Q1's
per-table COUNTS are the expectation; ordinal order on the two
converged tables is not production's and is not claimed to be.

**Q2 — constraints** (was: 16 / 7 / 3 / 6 / 5):

| Table | Expected | Delta vs RESTAGE-NOTES |
|---|---|---|
| course_lessons | **18** | RESTAGE's 16, + `course_lessons_module_id_fkey` (course_modules is staged — target guard passes, deviation 6 above), + QA's kept `course_lessons_course_id_slug_key` alongside `uq_course_id_slug_13`. `course_lessons_status_check` must read with production's definition including 'in_production' (CL-6). The other five target-guarded FKs (media_assets, course_lesson_versions, apprentice_skills, rubrics, video_jobs) remain expected-absent on the same terms as RESTAGE-NOTES states. |
| lesson_progress | **11** | RESTAGE's 7, + QA's kept `lesson_progress_course_id_fkey`, `lesson_progress_enrollment_id_fkey`, `lesson_progress_lesson_id_fkey`, `lesson_progress_user_id_course_id_lesson_id_key`. `lesson_progress_user_id_fkey` must read REFERENCES profiles(id) (LP-4). Subject to the tenant_id_not_null apply-time risk named above. |
| digital_workbooks | **3** | Unchanged (PK, slug unique, program_id FK — the FK reading ON DELETE SET NULL, kept divergence). |
| digital_workbook_sections | **4** | RESTAGE's 6 assumed a fresh M1 create, including both inline CHECKs; on the converged table the CHECKs never land (named divergence above). PK, (workbook_id, section_number) unique, both FKs. |
| digital_workbook_responses | **6** | RESTAGE's 5, re-based: PK on `id` (kept) instead of the composite PK, + QA's kept `digital_workbook_responses_user_id_section_id_key` UNIQUE, + `digital_workbook_responses_version_check` (WR-2). Both FKs and `digital_workbook_responses_answers_check` in its M6 form (validated after M7) as RESTAGE-NOTES expects. |

**Q3 — functions**: unchanged from RESTAGE-NOTES (this package
creates no functions; Part C's RPC lands against the converged
responses table, which is the point of WR-1/WR-2).

**Q4 — RLS flags**: unchanged — relrowsecurity true on all five;
relforcerowsecurity true only for lesson_progress (LP-5 here, and
again in restage Part B').

**Q5 — policies**: RESTAGE-NOTES lists stand, with one flip:
course_lessons expects **9**, not 8 — `course_lessons_authenticated_read`
lands because its dependency, public.course_modules, is staged
(deviation 6). The standing RESTAGE-NOTES caveat applies in full:
any other "expected absent" policy whose dependency turns out to be
staged in QA must be present, and its absence is a failure to
explain; symmetrically, any pre-existing QA policy on these five
tables that neither package created will appear in Q5 and must be
itemized against the Nov 19 bootstrap stages before the walk is
read — neither package removes policies it did not create.
lesson_progress 10 · digital_workbooks 1 ·
digital_workbook_sections 1 · digital_workbook_responses 3, as
RESTAGE-NOTES states.

**Q6 — indexes and triggers**: triggers still **zero** expected on
both tables (every production trigger function remains unstaged).
Index counts adjust for the kept duplicate uniques: course_lessons
**21** expected (Part A' landings: 17 standalone + PK + 2 unique
indexes = 20, + the index backing QA's kept
`course_lessons_course_id_slug_key`); lesson_progress **13** expected
(Part B' landings: 10 standalone + PK + the
`lesson_progress_user_id_lesson_id_key` unique's index = 12, + the
index backing QA's kept
`lesson_progress_user_id_course_id_lesson_id_key`). Any further
pre-existing QA-only index on either table adds a row and must be
itemized, per the Q5 caveat's logic.

## Safety confirmations

- The identity guard DO block is byte-identical to qa-restage-v2.sql's
  (verified by diff).
- The file contains **no DROP COLUMN, no DELETE / UPDATE / INSERT /
  TRUNCATE data statement** (verified by grep; the only DELETE tokens
  are `ON DELETE CASCADE` / `ON DELETE SET NULL` referential-action
  clauses inside foreign-key definitions copied from P2/M1, and the
  header sentence). No column is dropped, no row is read for update
  or written, nothing is renamed, and no table outside the five is
  altered.
- Idempotency: ADD COLUMN IF NOT EXISTS throughout; DROP/SET DEFAULT
  and DROP/SET NOT NULL are repeat-safe; the status_check swap is
  definition-guarded; the FK re-point is target-aware; every SET NOT
  NULL sits behind a count gate that raises before altering.
- Column-set verification: the 56 ADD COLUMN clauses (48 + 6 + 2)
  were checked mechanically against the dump's production column
  lists minus R2/R4/R6's QA lists — exact set equality for both big
  tables.
