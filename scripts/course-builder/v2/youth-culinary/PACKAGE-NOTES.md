# Youth Culinary Apprenticeship v2 — Package Notes (2026-12-24)

New course slug: `youth-culinary-v2-20261224` · Old course (untouched): `youth-culinary-apprenticeship`
Occupation: 3010CB · requiredHours = 144 · hoursBasis = "RAPIDS RTI provider assignment, occupation 3010CB (144h)"

Youth programme throughout: age-appropriate language, all knife/heat/chemical work framed as
supervised by an adult, and **no alcohol content anywhere** — no alcoholic beverages or
alcohol-based cooking ingredients in any lesson, quiz, or workbook prompt (recipes use stock,
juice, or vinegar-based alternatives).

## Duration arithmetic (lesson minutes → subject hours → required total)

| # | Module | Lessons (minutes) | Module minutes | Subject hours |
|---|--------|-------------------|----------------|---------------|
| 1 | Kitchen Safety & Food Safety Foundations | 300 + 300 + 300 (sim) + 300 (checkpoint) | 1200 | 20 |
| 2 | Knife Skills & Mise en Place (supervised) | 360 + 360 + 360 (checkpoint) | 1080 | 18 |
| 3 | Cooking Methods I: Dry Heat | 360 + 360 + 360 (checkpoint) | 1080 | 18 |
| 4 | Cooking Methods II: Moist Heat & Combination | 320 + 320 + 320 (checkpoint) | 960 | 16 |
| 5 | Stocks, Soups & Sauces | 280 + 280 + 280 (checkpoint) | 840 | 14 |
| 6 | Baking Basics | 320 + 320 + 320 (checkpoint) | 960 | 16 |
| 7 | Nutrition, Menus & Kitchen Math | 280 + 280 + 280 (checkpoint) | 840 | 14 |
| 8 | Teamwork, Service & Running a Station | 240 + 240 + 240 (checkpoint) | 720 | 12 |
| 9 | Career Exploration & Portfolio | 160 + 160 + 160 (checkpoint) | 480 | 8 |
| 10 | Review & Practical Demonstration | 160 (review) + 160 (checkpoint) + 160 (final exam) | 480 | 8 |
| | **Total** | **31 lessons** | **8640** | **144 = requiredHours exactly** |

8640 minutes ÷ 60 = 144.0 hours. Verified by `node scripts/course-builder/v2/verify-v2-package.mjs youth-culinary` — ALL CHECKS PASSED (31 lessons, 8640 minutes, 1 simulation lesson, 31 workbook sections).

## Lesson → standard mapping

Each module is one RTI subject from the task outline for occupation 3010CB, and its
`hourCategory` on every lesson is that subject name verbatim:

- Modules 1–2 serve food-safety and knife-safety competencies (danger zone 41–135°F, protein
  temperatures 165/155/145°F, 20-second handwashing, cut dimensions).
- Modules 3–5 serve cooking-method, stock/soup/sauce competencies (dry heat, moist heat and
  combination methods, mirepoix 2:1:1, roux 1:1, the mother sauces).
- Module 6 serves baking competencies (weighing, mixing methods, yeast 105–115°F).
- Module 7 serves nutrition, menu-planning, and kitchen-math competencies (worked halving/
  doubling, baker's percentages with flour = 100%).
- Modules 8–10 serve employability competencies: station operation and guest service, career
  exploration and an evidence-based portfolio, and a supervised practical demonstration.

## Final exam sampling (40 questions, no lesson quiz question reused verbatim)

Questions per module, roughly proportional to module hours: M1: 6 · M2: 5 · M3: 5 · M4: 4 ·
M5: 4 · M6: 5 · M7: 5 · M8: 3 · M9: 2 · M10: 1 = 40. Passing score 80 (32/40).

## Dedupe evidence

- Workbook: 31 sections, one per lesson, pdfPage 1–31 sequential. Unique prompts counted by
  the verifier and by construction (each prompt names its own lesson title/topic):
  31 unique `explain`, 31 unique `practice`, 31 unique `scenario` = **93 unique prompts**,
  plus 31 unique 5-item checklists. No generic template prompt is used as a section prompt.
- No two lessons share identical contentHtml (verifier hash check passed); every lesson,
  simulation, checkpoint (≥10 questions), and the final exam (40 questions) meets the SPEC
  minimums for objectives (≥3), key terms (≥5), content length (≥2,500 chars for
  lesson/simulation types), and quiz size (≥5).

## Simulation lessons

Exactly 1, as assigned:

| Lesson slug | simulator | simId |
|-------------|-----------|-------|
| `youth-culinary-03-food-safety-lab-simulation` | `scenario-sim` | `culinary-food-safety-lab` |

The `culinary-food-safety-lab` config is **integrator-supplied** (shared with the culinary
programme); this package only names the simId. The apply script resolves it through
`scripts/course-builder/v2/sim-registry.ts` (`resolveSimulation`) and, if the config is not
yet registered when it runs, stores the `{ simulator, simId }` reference and logs a warning
instead of failing.

## Shared-file changes needed

- Register the `culinary-food-safety-lab` scenario-simulation config in
  `lib/lms/simulations/index.ts` (integrator-supplied, shared with the culinary programme)
  if it is not already present at apply time. No other shared-file change is requested;
  none of the listed shared files were edited.

## Program page note (not edited under this task's deliverables)

`data/programs/culinary-apprenticeship.ts` still states an `hoursBreakdown` totalling
860 hours (80 online + 700 hands-on lab + 40 exam prep + 40 career placement) and a
"ServSafe Food Protection Manager" headline credential. That is the programme's overall
apprenticeship description, not the RTI figure; the RTI requirement applied here is the
144 hours assigned above. No price or funding field was changed.

## Assumptions / not verified

- The old course's current published state (28 lessons, 0 stated hours) is taken from the
  task assignment; the database was not queried and the apply script was **not run**
  (per instructions — files only, no commit).
- Column names in the apply script follow SPEC.md §"Apply script" and the existing
  `course_versions` / `digital_workbooks` schema in the repo migrations; they were not
  exercised against a live database in this build.
- ServSafe credential names are used descriptively as industry credentials students may
  pursue; this youth course by itself is taught and described as related instruction, not
  as a certification — the lessons state that explicitly.
