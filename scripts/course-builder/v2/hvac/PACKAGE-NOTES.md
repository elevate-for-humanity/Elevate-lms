# HVAC Technician v2 — Package Notes

Built 2026-12-24 per `scripts/course-builder/v2/SPEC.md`. Package:
`course.json`, `lessons/*.json` (58 files), `workbook.json`, applied by
`scripts/apply-hvac-v2.ts` (dry-run by default; `--apply` writes).
Nothing was committed and the apply script was not run.

- New course slug: `hvac-v2-20261224` · Title: **HVAC Technician**
- Program slug: `hvac-technician`
- Old courses (frozen forward-only, never edited):
  `hvac-technician-complete-20261013` (published 1-lesson stub) and
  `hvac-technician` (archived, 96 lessons). The published EPA 608 course
  `epa608-replacement-20261019` is untouched and stays the standalone
  credential course; this package's EPA module is preparation inside the
  program, not a replacement for it.
- `requiredHours = 230`, `hoursBasis = "Program total 230h (platform programs table)"`.
  The program page data (`data/programs/hvac-technician.ts`) was checked:
  its hours breakdown sums to 230 and states no conflicting total, so no
  program-page correction was needed.

## ⚠️ 623-hour RAPIDS assignment vs this 230-hour course

The registered HVAC occupation (0637) carries a **623-hour RTI provider
assignment in RAPIDS**. This 230-hour course is the **platform program of
record** (the platform `programs` total for HVAC Technician is 230h).
The two figures are **not** the same thing and were **not** merged: the
623h figure is the registered apprenticeship RTI assignment; the 230h
course is the platform's delivered program. This relationship is flagged
here for the integrator/owner — if the apprenticeship RTI delivery must
match the RAPIDS assignment, that is a program-design decision above
this package, not something this build silently reconciles.

## Duration proof — sums to exactly 230 hours

12 modules, one per subject; every lesson's `hourCategory` is its
module's subject title. 13,800 minutes total = 230.0h exactly.

| # | Module | Lessons | Minutes | Hours |
|---|--------|---------|---------|-------|
| 1 | HVAC Safety, Tools & Trade Math | 5 | 960 | 16 |
| 2 | Electricity for HVAC | 6 | 1,440 | 24 |
| 3 | Refrigeration Cycle & Refrigerants | 6 | 1,560 | 26 |
| 4 | EPA 608 Certification Preparation | 5 | 1,200 | 20 |
| 5 | Airflow, Duct Systems & Ventilation | 5 | 1,080 | 18 |
| 6 | Heating Systems: Gas, Oil & Electric | 6 | 1,680 | 28 |
| 7 | Heat Pumps & Defrost Systems | 4 | 1,080 | 18 |
| 8 | Controls, Thermostats & Smart Systems | 4 | 840 | 14 |
| 9 | System Installation & Start-Up | 5 | 1,200 | 20 |
| 10 | Troubleshooting & Diagnostics | 6 | 1,560 | 26 |
| 11 | Customer Service, Codes & Business Practices | 3 | 480 | 8 |
| 12 | Certification Review & Final Assessment | 3 | 720 | 12 |
| | **Total** | **58** | **13,800** | **230** |

Per-lesson minutes: Module 1 lessons 180×4 + checkpoint 240; Modules 2,
4, 9 lessons 240 each; Modules 3, 10 lessons 260 each; Module 5 lessons
240×4 + checkpoint 120; Module 6 lessons 280 each; Module 7 lessons 270
each; Module 8 lessons 210 each; Module 11 lessons 160 each; Module 12
lessons 240 each. The repo verifier confirms: "total duration: 13800
minutes = 230 hours (required 230)".

## Lesson → subject/competency mapping

Every lesson's `hourCategory` equals its module subject (above). Lesson
slugs, types, minutes and quiz sizes are listed in `course.json` order:

- **Safety, Tools & Trade Math:** `hvac-safety-01-foundations-ppe-loto` (lesson),
  `hvac-safety-02-osha-hazard-inspection-sim` (simulation),
  `hvac-tools-01-hand-tools-gauges-meters`, `hvac-math-01-trade-math-foundations`,
  `hvac-safety-checkpoint` (10 Qs).
- **Electricity:** `hvac-electricity-01-ohms-law-worked`,
  `-02-circuits-components`, `-03-motors-capacitors-diagrams`,
  `-04-live-testing-safety`, `hvac-electricity-checkpoint` (10 Qs),
  `-05-control-wiring-field-practice`.
- **Refrigeration:** `hvac-refrigeration-01-cycle-components`,
  `-02-pt-charts-superheat-subcooling`, `-03-refrigerants-recovery`,
  `-04-manifold-charging-sim` (simulation), `hvac-refrigeration-checkpoint` (10 Qs),
  `-05-compressors-accessories-oil`.
- **EPA 608:** `hvac-epa-01-core`, `-02-type-i`, `-03-type-ii`,
  `-04-type-iii-universal-review`, `hvac-epa-checkpoint` (10 Qs).
- **Airflow:** `hvac-airflow-01-cfm-math-worked`,
  `-02-static-pressure-duct-design`, `-03-ventilation-iaq`,
  `hvac-airflow-checkpoint` (10 Qs), `-04-duct-installation-balancing`.
- **Heating:** `hvac-heating-01-gas-furnaces-sequence`,
  `-02-combustion-co-safety`, `-03-oil-heating`,
  `-04-electric-heat-troubleshooting-heating`, `hvac-heating-checkpoint` (10 Qs),
  `-05-furnace-installation-venting`.
- **Heat Pumps:** `hvac-heatpumps-01-cycle-reversing-valve`,
  `-02-defrost-aux-heat`, `hvac-heatpumps-checkpoint` (10 Qs),
  `-03-inverter-mini-splits`.
- **Controls:** `hvac-controls-01-thermostats-smart-systems`,
  `-02-zoning-sensors-iaq-controls`, `hvac-controls-checkpoint` (10 Qs),
  `-03-boards-sensors-error-codes`.
- **Installation:** `hvac-install-01-load-sizing-manual-j`,
  `-02-setting-lineset-brazing`, `-03-evacuation-charging-startup`,
  `hvac-install-checkpoint` (10 Qs), `-04-replacement-changeouts`.
- **Troubleshooting:** `hvac-trouble-01-systematic-method`,
  `-02-electrical-refrigeration-faults`, `-03-heating-airflow-scenarios`,
  `-04-osha-safety-sim-review` (a review *lesson* about the sim, not a
  second sim instance), `hvac-troubleshooting-checkpoint` (10 Qs),
  `-05-cooling-scenarios`.
- **Business:** `hvac-business-01-customer-communication`,
  `-02-codes-permits-records`, `hvac-business-checkpoint` (10 Qs).
- **Review & Final:** `hvac-review-01-cooling-heating-comprehensive`,
  `hvac-review-02-epa-final-review`, `hvac-final-exam` (exam, 46 Qs).

Content provenance: numbers are carried from the repo's own curriculum —
PT values from `lib/courses/hvac-diagnostic-exercises.ts` (R-410A
118 psig↔40°F, 145↔50, 418↔115; R-22 57↔40, 226↔95; R-454B 101↔40),
worked Ohm's-law, CFM (area × FPM; sensible-heat formula), superheat/
subcooling, manifold and gas-pressure calculations throughout. No lesson
content is duplicated (verifier-enforced), and no archived-course lesson
was copied verbatim — archived subject structure informed the outline;
all prose is newly authored to the v2 standard.

## Assessment design

- Every lesson quiz: 5 questions (checkpoints 10), including
  scenario/calculation items with explanations. **386 quiz questions**
  across the course.
- **Final exam: 46 questions**, newly written (zero verbatim reuse of
  lesson-quiz prompts — checked programmatically), sampled across all
  modules roughly proportional to module hours: Safety 3, Electricity 5,
  Refrigeration 6, EPA 4, Airflow 4, Heating 6, Heat Pumps 4, Controls 3,
  Installation 4, Troubleshooting 5, Business 2. (Module 12 is the review
  module itself and contributes no separate bank.)

## Simulation lessons (exactly 2)

| Lesson slug | simulator | simId |
|---|---|---|
| `hvac-refrigeration-04-manifold-charging-sim` | `manifold-gauge-charging` | `manifold-gauge-charging` |
| `hvac-safety-02-osha-hazard-inspection-sim` | `scenario-sim` | `osha-hazard-inspection-lab` |

Both carry full teaching content (≥2,500 chars) and a 5-question quiz.
The apply script resolves both through
`scripts/course-builder/v2/sim-registry.ts` `resolveSimulation()` —
manifold support was present in the registry at build time — and merges
the config into `content_json.experience.simulation`.

## Workbook

58 sections, one per lesson in course order, `pdfPage` sequential
(1–58), teaching narrative ≥600 chars each. Dedupe evidence (checked
programmatically): **58 unique explain prompts, 58 unique practice
prompts, 58 unique scenario prompts** — all diagnostic-worksheet /
calculation-drill style and topic-specific; 259 checklist items total
(≥4 per section).

## Verification

`node scripts/course-builder/v2/verify-v2-package.mjs hvac` →
**ALL CHECKS PASSED** (58 lessons, 13,800 min = 230h, 2 simulation
lessons, 58 workbook sections, 58 unique explain prompts).
`scripts/apply-hvac-v2.ts` passes an esbuild syntax check; a full
`tsc` typecheck could not be run because `node_modules` is not
installed in this worktree.

## Shared-file changes needed

None were made (per instructions). The integrator should note:

1. **`course_lessons.lesson_type` has no `simulation` value** (enum:
   lesson/quiz/checkpoint/lab/assignment/exam/certification). The apply
   script stores the two simulation lessons as `lab` with the full
   simulation config preserved in `content_json.experience.simulation`.
   If a true `simulation` type is wanted, an enum migration is needed.
2. **`digital_workbook_sections.prompts` CHECK constraint** requires a
   JSON array of length 3, while SPEC §3 models prompts as an object
   `{explain, checklist, practice, scenario}`. The apply script stores
   `[explain, practice, scenario]` and preserves the checklist inside
   the section `content` text. Reconciling the SPEC shape with the
   schema needs either a migration (jsonb object) or a SPEC amendment.
3. **`digital_workbooks` requires `cover_image` and
   `source_library_id` (NOT NULL).** `workbook.json` declares
   `coverImage: /images/workbooks/hvac-technician-workbook.jpg` and
   `sourceLibrarySlug: hvac-technician`; the apply script fails loudly
   if no `content_library` row with that slug exists — the integrator
   must confirm/create that library row and the cover asset.
4. **`hour_category` schema drift:** a compliance migration constrains
   `course_lessons.hour_category` to values like didactic/practical,
   while SPEC §3 sets `hourCategory` to the subject name. The apply
   script keeps the subject name inside `content_json.hourCategory` and
   does not write the constrained column; aligning the two needs a
   migration or a mapping decision.
5. **Unverifiable from here:** the live DB state of the old courses'
   `course_versions` rows was not queried (no DB access in this build
   environment); the apply script handles both cases (freeze if
   unversioned, skip if already versioned) and never updates or deletes
   old-course rows or `program_enrollments`.
