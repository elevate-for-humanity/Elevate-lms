# EMT v2 Package — Build Notes (2026-12-24)

Package: `scripts/course-builder/v2/emt/` · Apply script: `scripts/apply-emt-v2.ts`
New course slug: `emt-v2-20261224` · Old course (untouched): `emt-apprenticeship`
Standard: National EMS Education Standards / NHTSA subject areas; program total
180h per the platform `programs` table (`total_hours = 180`).

## Duration arithmetic (exact)

| # | Module | Subject hours | Lessons | Lesson minutes | Check |
|---|--------|---------------|---------|----------------|-------|
| 1 | EMS Systems, Safety & Professional Practice | 10 | 4 | 150+150+150+150 = 600 | 10 × 60 ✓ |
| 2 | Anatomy, Physiology & Medical Terminology | 20 | 5 | 240×5 = 1,200 | 20 × 60 ✓ |
| 3 | Airway Management & Ventilation | 18 | 5 | 220+220+220+220+200 = 1,080 | 18 × 60 ✓ |
| 4 | Patient Assessment | 22 | 5 | 240+240+300+300+240 = 1,320 | 22 × 60 ✓ |
| 5 | Pharmacology & Medication Administration | 10 | 3 | 200+200+200 = 600 | 10 × 60 ✓ |
| 6 | Shock, Resuscitation & BLS | 14 | 4 | 210×4 = 840 | 14 × 60 ✓ |
| 7 | Medical Emergencies | 30 | 6 | 300×6 = 1,800 | 30 × 60 ✓ |
| 8 | Trauma Emergencies | 26 | 6 | 260×6 = 1,560 | 26 × 60 ✓ |
| 9 | Special Populations | 16 | 5 | 240+240+240+120+120 = 960 | 16 × 60 ✓ |
| 10 | EMS Operations | 8 | 4 | 160+120+120+80 = 480 | 8 × 60 ✓ |
| 11 | NREMT Exam Preparation & Skills Review | 6 | 3 | 120+120+120 = 360 | 6 × 60 ✓ |
| | **Total** | **180** | **50** | **10,800 min** | **= 180h exactly ✓** |

Verified by `node scripts/course-builder/v2/verify-v2-package.mjs emt` →
**ALL CHECKS PASSED** (50 lessons, 10,800 minutes, 50 workbook sections).
The apply script's bare (dry-run) mode re-validates the same arithmetic from
the package files before printing its plan; that dry run was executed and
printed the plan above with no database connection.

## Lesson → standard mapping (National EMS Education Standards subject areas)

- **Module 1 — EMS Systems, Safety & Professional Practice (10h):** EMS systems,
  medical direction, scope of practice across the four national practitioner
  levels; medical-legal/ethical practice (consent, refusal, negligence,
  abandonment, HIPAA, mandated reporting); workforce safety and wellness
  (standard precautions, body mechanics, stress, scene safety).
- **Module 2 — Anatomy, Physiology & Medical Terminology (20h):** body systems,
  cavities/quadrants, homeostasis; cardiovascular/respiratory structure and
  function (cardiac output = HR × SV); nervous/musculoskeletal/integumentary
  systems; medical terminology and directional language.
- **Module 3 — Airway Management & Ventilation (18h):** airway assessment and
  opening maneuvers, OPA/NPA; oxygen therapy by device with flow rates and
  FiO₂, cylinder-duration calculation; bag-mask ventilation rates/volumes by
  age; suctioning time limits and foreign-body obstruction sequences by age.
- **Module 4 — Patient Assessment (22h):** scene size-up, primary assessment,
  SAMPLE/OPQRST history, vital-sign ranges by age, Glasgow Coma Scale with
  worked scoring, secondary assessment (DCAP-BTLS), reassessment intervals,
  documentation and handoff.
- **Module 5 — Pharmacology (10h):** pharmacology principles and the EMT
  medication list with doses/routes per EMT scope — aspirin 162–324 mg
  chewed, nitroglycerin 0.4 mg SL (assistance, with BP and ED-medication
  contraindication checks), epinephrine auto-injector 0.3 mg IM adult /
  0.15 mg pediatric, naloxone intranasal/IM titrated to breathing, oral
  glucose 15 g, albuterol MDI/nebulizer. Scope boundaries vs AEMT/Paramedic
  stated throughout.
- **Module 6 — Shock, Resuscitation & BLS (14h):** shock classification
  (hypovolemic, cardiogenic, obstructive, distributive) and staging
  (compensated/decompensated); CPR parameters by age (rate 100–120, depths,
  ratios, recoil, compression fraction); AED operation, shockable rhythms,
  post-ROSC care.
- **Module 7 — Medical Emergencies (30h):** cardiac (ACS, dissection, PE,
  CHF), respiratory (asthma, COPD, pneumonia), neurologic (stroke scales and
  last-known-well, seizures/status epilepticus, AEIOU-TIPS), endocrine
  (hypoglycemia, DKA/HHNS), allergic (anaphylaxis), toxicologic (toxidromes,
  CO, poison control), environmental (heat/cold), abdominal/GU/hematologic.
- **Module 8 — Trauma Emergencies (26h):** kinematics and CDC field triage;
  hemorrhage control (tourniquet, packing, hemostatic dressings); head/spine/
  chest trauma; abdominal, musculoskeletal (traction splint, PMS), and burns
  (rule of nines with worked calculations); trauma assessment and transport.
- **Module 9 — Special Populations (16h):** pediatrics (Pediatric Assessment
  Triangle, age-banded vitals, croup/epiglottitis), geriatrics (GEMS,
  polypharmacy, atypical presentations), obstetrics/neonatal (delivery,
  APGAR with worked scoring, previa/abruption, prolapsed cord, postpartum
  hemorrhage), behavioral emergencies and patients with special challenges.
- **Module 10 — EMS Operations (8h):** ambulance operations and due regard,
  phases of a call, communications; extrication/rescue awareness; MCI triage
  (START/JumpSTART with worked RPM examples) and hazmat awareness/zones.
- **Module 11 — NREMT Preparation (6h):** psychomotor station review against
  critical criteria; cognitive-exam (CAT) strategy and blueprint; the
  40-question comprehensive final exam.

## Simulation lessons

Exactly 1, per task specification:

| Lesson | Type | Simulator | simId |
|--------|------|-----------|-------|
| `emt-04-assessment-simulation` | simulation | `scenario-sim` | `emt-patient-assessment-lab` |

The config is integrator-supplied and was confirmed present in the repo:
`lib/lms/simulations/emt-patient-assessment-simulation.ts`, registered in
`SCENARIO_SIMULATIONS` in `lib/lms/simulations/index.ts` (line 48), so
`resolveSimulation('scenario-sim', 'emt-patient-assessment-lab')` in
`scripts/course-builder/v2/sim-registry.ts` resolves it at apply time. The
lesson teaches the full primary-assessment sequence the lab rehearses and
states plainly that a simulation does not establish practical competence.
The lesson still carries full teaching content (≥2,500 chars), ≥5 key terms,
and a 5-question quiz, per the content standard.

## Dedupe evidence

- Workbook: 50 sections, one per lesson, `pdfPage` sequential 1–50.
  Unique prompts: **50 explain + 50 practice + 50 scenario = 150 unique
  narrative prompts** (verified programmatically — zero duplicates), plus
  50 unique checklists of ≥4 items each. Every prompt is specific to its
  section's topic (assessment drills, vitals/GCS/cylinder/rule-of-nines
  calculations, documentation exercises); no generic template prompts.
- Lessons: 50 unique `contentHtml` bodies (hash-checked; no duplicates).
- Quizzes: 355 questions across the course, all 355 unique prompts.
- Final exam: 40 questions, **zero verbatim overlap** with any lesson or
  checkpoint quiz (checked programmatically), sampled across all modules
  roughly proportional to module hours:
  M1 ×2, M2 ×4, M3 ×4, M4 ×5, M5 ×2, M6 ×3, M7 ×7, M8 ×6, M9 ×3, M10 ×2,
  M11 ×2 = 40.
- Checkpoints: one per module (11), each with 12 questions drawn from that
  module only.

## Workbook storage mapping (apply script)

`digital_workbook_sections.prompts` is a `jsonb` array of exactly 3 strings
per the table's CHECK constraint (migration `20261028003222`). The apply
script therefore stores `[explain, practice, scenario]` in that column; the
full prompt object including the checklist remains the source of truth in
`workbook.json`. `digital_workbooks.cover_image` and `source_library_id` are
NOT NULL: the script inherits them from the program's existing workbook row
when one exists, otherwise falls back to `''` / `'emt-v2-20261224'`.

## Shared-file changes needed

None. The simulation config and verifier entry for
`emt-patient-assessment-lab` already exist; no changes to
`lib/compliance/appendix-a-standards.ts`, `lib/simulations/registry.ts`,
`lib/lms/simulations/index.ts`,
`components/lms/InteractiveLessonExperience.tsx`, or
`apps/lms/app/api/learner/interactions/route.ts` are required.

## Assumptions and items the integrator should verify (not verified here)

- **Apply script not run.** Per instructions, the script was written and its
  dry-run plan executed against stub modules only (this worktree has no
  `node_modules` installed); `--apply` was never executed and no database
  was touched. Old-course state (10 lessons, published) is as stated in the
  task, not independently re-read from the database.
- **`lesson_type` value `simulation`.** The apply script writes
  `lesson_type` = the package `type` verbatim (`lesson`, `simulation`,
  `checkpoint`, `exam`) per SPEC §Apply step 4. The original `lesson_type`
  enum (migration `20260402000006`) did not list `simulation`; later
  course-factory migrations use the column without an obvious enum
  extension in the files reviewed. The integrator should confirm the live
  enum accepts `simulation` (or map it) before running `--apply`.
- **`hour_category` values.** Package lessons carry the National EMS
  Education Standards subject name in `hourCategory`, per SPEC. Migration
  `20260413000100` added an `hour_category` CHECK constraint listing
  delivery-method values (`didactic`, `practical`, …); whether that
  constraint still stands on the live table was not verifiable from the
  repo alone. The integrator should confirm before `--apply`.
- **`course_lessons.content`** is written with the lesson HTML string,
  following the existing `scripts/apply-barber-content.ts` pattern.
- **Program page.** No file under `data/programs/` was changed: the task
  assigned no program-page corrections for EMT and prohibited price/funding
  changes. The EMT program is registered in `lib/program-registry.ts`
  (slug `emt-apprenticeship`); no `data/programs/` EMT file exists.
