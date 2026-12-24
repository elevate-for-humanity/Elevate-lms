# Culinary Arts v2 — Package Notes (2026-12-24)

Course: **Culinary Apprenticeship** — new slug `culinary-v2-20261224`; old course
`culinary-apprenticeship` untouched (forward-only per SPEC.md).
`requiredHours = 1000`, `hoursBasis = "Program total 1000h (platform programs table)"`.
Instructor of record: Debbie Footman Williams (Chef & Baker, Le Cordon Bleu), referenced
in content only as the program chef instructor role; no biographical claims added.

Kitchen-lab lessons are written throughout as **supervised in-person practice with
instructor sign-off**; lesson text states explicitly that a quiz does not establish
cooking competence and that competencies are signed off at the station.

## Duration arithmetic (verified by scripts/course-builder/v2/verify-v2-package.mjs — ALL CHECKS PASSED)

Total: 60,000 lesson minutes = **1,000 hours exactly**. Per module (lesson minutes → subject hours):

| Module | Subject hours | Lesson minutes |
|---|---|---|
| Food Safety & Sanitation (ServSafe) | 80 | 1500 + 1500 + 1200 + 600 = 4800 |
| Knife Skills & Kitchen Fundamentals | 90 | 1500 + 1800 + 1500 + 600 = 5400 |
| Stocks, Soups & Sauces | 90 | 1800 + 1500 + 1500 + 600 = 5400 |
| Cooking Methods: Dry Heat, Moist Heat, Combination | 120 | 2100 + 2100 + 2100 + 900 = 7200 |
| Proteins: Meat, Poultry, Seafood | 120 | 2100 + 2100 + 2100 + 900 = 7200 |
| Vegetables, Grains, Pasta & Legumes | 80 | 1500 + 1500 + 1200 + 600 = 4800 |
| Breakfast & Garde Manger | 70 | 1500 + 1200 + 900 + 600 = 4200 |
| Baking & Pastry Fundamentals | 100 | 2100 + 1800 + 1500 + 600 = 6000 |
| Menu Planning, Costing & Kitchen Math | 60 | 1200 + 1200 + 600 + 600 = 3600 |
| Kitchen Operations, Stations & Service | 110 | 1800 + 2100 + 1800 + 900 = 6600 |
| World Cuisines & Dietary Practice | 50 | 1200 + 900 + 600 + 300 = 3000 |
| Professional Development & Certification Review | 30 | 600 + 420 + 300 + 480 = 1800 |

Subject hours sum: 80+90+90+120+120+80+70+100+60+110+50+30 = **1000**.

## Structure

- 48 lessons: 34 `lesson`, 1 `simulation`, 12 `checkpoint` (one per module, 10 questions
  each, drawn from that module's key terms), 1 final `exam`.
- Every lesson ≥5 key terms, ≥3 objectives, ≥5 quiz questions (scenario/calculation types
  included — 343 quiz questions total across the package: 258 recall, 65 scenario,
  20 calculation). Content lessons run 4,991+ characters of instruction each.
- Numbers taught with the content: ServSafe danger zone 41–135°F; poultry 165°F, ground
  meats 155°F, seafood 145°F; two-stage cooling; knife cuts by dimension (julienne
  1/8×1/8×2 in, brunoise 1/8-in cube, bâtonnet 1/4×1/4×2–2½ in, dice 1/4 / 1/2 / 3/4 in);
  five mother sauces + derivatives (Mornay, suprême, allemande, béarnaise, demi-glace);
  worked AP/EP yield math, worked recipe conversion (conversion factor), worked baker's
  percentages (scaling + hydration calculations).

## Final exam sampling (48 questions, proportional to module hours, no verbatim reuse of lesson quiz questions — verified programmatically: 0 overlapping prompts)

Questions per module: Food Safety 4 · Knife Skills 4 · Stocks/Soups/Sauces 4 ·
Cooking Methods 6 · Proteins 6 · Vegetables/Grains/Pasta/Legumes 4 · Breakfast & Garde
Manger 3 · Baking & Pastry 5 · Menu/Costing/Math 3 · Kitchen Operations 5 ·
World Cuisines & Dietary 2 · Professional Development 2. Total 48 (≥40 required).

## Simulation lessons (exactly 1, per task)

| Lesson | Simulator | simId |
|---|---|---|
| culinary-food-safety-02-temperature-control-lab | scenario-sim | culinary-food-safety-lab |

The lesson carries full teaching content (temperature control, danger zone, cook/hold/
cool/reheat standards) plus a 5-question quiz; it teaches the ServSafe judgment the lab
rehearses. **The simulation configuration is integrator-supplied** (per task): the lesson
names only `{ simulator, simId }`, and the apply script resolves the config through
`scripts/course-builder/v2/sim-registry.ts` (`resolveSimulation`) at apply time. At
verification time the simId was present in the verifier's known-sim list and
`lib/lms/simulations/index.ts` imports a `CULINARY_FOOD_SAFETY_SIMULATION` — the
integrator registration appears to have landed in parallel; the apply script will throw
at apply time if resolution fails, before any lesson write.

## Workbook dedupe evidence

- 48 sections, one per lesson, same order, pdfPage sequential 1–48.
- Unique prompts (verified programmatically): explain 48/48 unique, practice 48/48
  unique, scenario 48/48 unique; checklist sets 48/48 unique (station logs, costing
  worksheets, temperature drills, yield records — each written for its section's topic).
- No two lessons share identical content (verifier content-hash check passed).

## Lesson → standard mapping

Each module serves the corresponding subject of the 1,000-hour Culinary Apprenticeship
program outline (platform programs table): food safety instruction is aligned to ServSafe
(National Restaurant Association) standards and FDA Food Code temperatures; protein,
method and operations modules serve the supervised kitchen-lab competencies of the
registered Youth Culinary / Production Cook occupation as described in
`data/programs/culinary-apprenticeship.ts`. There is no separate signed Appendix A RTI
outline for culinary in the repo standards file (`lib/compliance/appendix-a-standards.ts`
carries no culinary entry — checked), so the task-supplied 12-subject / 1,000-hour outline
governs; hourCategory on every lesson is its module subject name.

## Program page fix made (data/programs/culinary-apprenticeship.ts — this program's file only)

- `hoursBreakdown` summed to 860 (80+700+40+40) and `pricingIncludes` claimed "860 hours
  supervised training," contradicting the program's 1,000-hour total. Corrected to
  120 online + 800 hands-on lab + 40 exam prep + 40 career placement = 1,000, and the
  pricing line now reads "1,000 hours of training — theory plus supervised kitchen lab."
- No prices, funding fields, credentials or salary figures were changed.

## Shared-file changes needed

- None known. The culinary simId registration in `lib/lms/simulations/index.ts` and the
  verifier's known-sim list appears to have been applied by the integrator already
  (observed during verification). If `resolveSimulation('scenario-sim', 'culinary-food-safety-lab')`
  does not resolve in the integrator's tree, that registration is the one shared-file
  change required — the apply script fails safe (throws before writing lessons) if it
  cannot resolve.

## Assumptions / not verified

- The old course's current live state (published, 10 lessons, 0 stated hours) is taken
  from the task brief; the apply script resolves the old course by slug at apply time and
  freezes it as published v1 if unversioned.
- The apply script was NOT run (per task). Its TypeScript parses cleanly (esbuild bundle
  check passed), but a live dry-run could not be executed in this worktree because
  `node_modules` is not installed here (the same `dotenv` resolution failure affects the
  existing sibling scripts, e.g. apply-barber-content.ts, in this tree). Run
  `pnpm install` then `pnpm tsx scripts/apply-culinary-v2.ts` for the dry-run plan before
  `--apply`.
- `course_versions` / `course_version_modules` / `course_version_lessons` insert shapes
  follow SPEC.md §Apply script exactly; if the live schema carries additional required
  columns, the integrator adjusts at apply time (dry-run + first apply will surface it).
- No review file for culinary existed in `~/workspace/beauty-workbooks-review-20261224/`
  (beauty programs only); the task brief's outline and standards were the work order.
