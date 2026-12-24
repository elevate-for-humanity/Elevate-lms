# AI Engineering v2 — Package Notes (2026-12-24)

New course: `ai-engineering-v2-20261224` · Old course (untouched): `ai-engineering`
(draft, inactive, 12 lessons, ~19 stated hours).
Requirement: **150 hours** — `requiredHours = 150`,
`hoursBasis = "RAPIDS RTI provider assignment for occupation 1129CB (150h)"`
(the registered AI Engineer occupation RAPIDS 1129CB lists Elevate's RTI
provider at 150 hours of related instruction).

## Duration arithmetic (proof of exactly 150h)

| Module | Subject hours | Lessons (minutes) | Module minutes |
|---|---|---|---|
| AI & Machine Learning Foundations | 20 | 360 + 360 + 360 + 120 (checkpoint) | 1,200 |
| Python for AI Engineering | 25 | 450 + 450 + 450 + 150 (checkpoint) | 1,500 |
| Data Handling & Evaluation | 20 | 360 + 360 + 360 + 120 (checkpoint) | 1,200 |
| Prompt Engineering & LLM Application Development | 25 | 450 + 450 + 450 + 150 (checkpoint) | 1,500 |
| Retrieval Systems & Vector Data | 15 | 390 + 390 + 120 (checkpoint) | 900 |
| Agents, Tooling & Workflow Automation | 20 | 360 (simulation) + 360 + 360 + 120 (checkpoint) | 1,200 |
| AI Safety, Verification & Responsible Deployment | 15 | 390 + 390 + 120 (checkpoint) | 900 |
| Capstone Project & Portfolio | 10 | 240 (practical) + 120 + 60 (checkpoint) + 180 (final exam) | 600 |
| **Total** | **150** | **30 lessons** | **9,000 min = 150.0h** |

Subject hours sum: 20 + 25 + 20 + 25 + 15 + 20 + 15 + 10 = **150 = requiredHours**.
Verified by `node scripts/course-builder/v2/verify-v2-package.mjs ai-engineering`
→ **ALL CHECKS PASSED** (30 lessons, 9,000 minutes, 1 simulation lesson,
30 workbook sections).

## Lesson → standard mapping

Each module serves the RTI subject of the same name in the 150-hour outline
for occupation 1129CB; `hourCategory` on every lesson carries that subject name.

- **AI & ML Foundations (20h)** — system anatomy (model/data/inference),
  LLM mechanics (tokens, embeddings, attention, context, temperature),
  learning paradigms, overfitting and the held-out test discipline.
- **Python for AI Engineering (25h)** — core Python and defensive data
  transformation, NumPy/pandas profiling and per-group reporting, API
  discipline (keys, timeouts, status codes, backoff) and pytest.
- **Data Handling & Evaluation (20h)** — pipeline quality scorecards,
  leakage and train/serve skew, stratified splits, confusion-matrix
  arithmetic (worked: TP30/FP20/FN10/TN940 → accuracy .970, precision .60,
  recall .75, F1 .667), layered LLM evaluation with golden sets.
- **Prompt Engineering & LLM Application Development (25h)** — prompt
  anatomy, few-shot design, JSON output contracts with validation + repair,
  API integration behind a function boundary, streaming judgement, cost
  ledger / cost per successful task, reliability chain and fallback ladders.
- **Retrieval Systems & Vector Data (15h)** — embeddings and cosine
  similarity (worked by hand), chunking, recall@k, hybrid search, full RAG
  pipeline, grounded generation with citations and abstention, groundedness
  auditing.
- **Agents, Tooling & Workflow Automation (20h)** — agent loop, compounding
  error arithmetic (0.95^10 ≈ 0.60), tool schemas and least privilege,
  autonomy levels, shadow mode, exception paths, review-load arithmetic.
- **AI Safety, Verification & Responsible Deployment (15h)** — verification
  ladder, hallucination taxonomy and controls, prompt-injection defence in
  depth, NIST AI RMF (Govern/Map/Measure/Manage), system cards, per-group
  gates, drift monitoring, incident response.
- **Capstone Project & Portfolio (10h)** — hands-on capstone practical
  (full brief + published rubric + quiz), portfolio/evidence lesson,
  capstone readiness checkpoint, comprehensive final exam.

## Simulation lessons

Exactly **ONE** simulation lesson ships in this package, per the build task:

- `ai-v2-15-workflow-lab-simulation` — type `simulation`,
  `{ "simulator": "scenario-sim", "simId": "ai-engineering-workflow-lab" }`
  (existing, registered in `lib/lms/simulations/ai-engineering-simulation.ts`
  and in the verifier's KNOWN_SIMS set). Full teaching content, objectives,
  5 key terms, and a 5-question quiz are included, per SPEC.

The second hands-on lesson the task called for is **not** a duplicate
simulation (duplicate simId references are not allowed). It is the capstone
practical, `ai-v2-20-capstone-practical`, type `lesson`, carrying the full
project brief, the complete published rubric (100 points, criterion weights,
55-point cap for an unevaluated demo), and a 5-question quiz.

## Final exam sampling

`ai-v2-22-final-exam` — 40 questions, **5 per module × 8 modules**, roughly
proportional to module hours at the module level (equal 5-question blocks;
the two 25h modules and the 10h capstone bracket the range). Verified
programmatically: **0 verbatim overlaps** between exam questions and any
lesson/checkpoint quiz question in the package.

## Dedupe evidence

- Workbook: 30 sections (one per lesson, same order, pdfPage 1–30 sequential).
  Unique prompts: **explain 30/30, practice 30/30, scenario 30/30**;
  checklists 30/30 unique sets, each ≥4 concrete items. Every prompt is
  topic-specific to its section (labs, code reviews, evaluation exercises) —
  no generic template prompts.
- No two lessons share identical contentHtml (verifier-checked). Every
  lesson/checkpoint content is authored for this package; nothing is carried
  over from the old 12-lesson course, so nothing is pasted twice.
- Quiz questions are unique within each lesson (verifier-checked) and the
  final exam reuses none verbatim (checked above).

## Content standard

Every `lesson`/`simulation` lesson carries ≥2,500 characters of instruction
with working Python code examples, worked arithmetic (inference cost,
precision/recall/F1, cosine similarity, recall@k, compounding success,
review load), numbered procedures, ≥5 key terms, ≥3 objectives, and ≥5 quiz
questions mixing recall, scenario, and calculation types. Checkpoints carry
10 questions each (one per module, 8 total); the exam carries 40.

## Program page (data/programs/ai-engineering.ts)

Reviewed. The page describes the **old short course accurately** — "short
online foundation course", twelve lessons, about 19 planned hours, not
ETPL/WIOA approved, tuition not set — and does **not** present it as the
150-hour apprenticeship RTI. No overstatement was found, so **no correction
was made** and no price/funding field was touched. The 150-hour RTI is this
new v2 course, which is a separate course row; if a future program page is
created for the apprenticeship version, it must not reuse the short-course
page's 19-hour description.

## Apply script

`scripts/apply-ai-engineering-v2.ts` — modeled line-for-line on
`scripts/apply-barber-v2.ts` with the simulation resolution pattern from
`scripts/apply-bookkeeping-v2.ts` (`resolveSimulation` from
`scripts/course-builder/v2/sim-registry.ts`, so the lesson package names
only the simId and the full registered config is merged into
`content_json.experience.simulation` at apply time). Dry-run by default;
freezes the old course as published v1 if it has none; inserts the new
course, modules, lessons, workbook + sections; snapshots the new course as
its published v1; never updates or deletes old-course rows. **Not run** —
per the build task, the integrator runs it.

## Shared-file changes needed

None. The simId `ai-engineering-workflow-lab` is already registered; no
change to `lib/simulations/registry.ts`, `lib/lms/simulations/index.ts`,
`lib/compliance/appendix-a-standards.ts`, the interactions route, or the
lesson experience component is required.

## Assumptions / not verified

- The old course is resolved by slug `ai-engineering` at apply time; its
  live row state (draft/inactive, 12 lessons) is taken from the build task,
  not re-read from the database in this build (no DB access was used).
- `programSlug` in course.json is `ai-engineering`, matching the existing
  program record; the apply script copies `program_id` from the old course
  row, so no program id is hard-coded anywhere in the package.
- The apply script was not executed and could not be typechecked in this
  worktree (no `node_modules` installed); it is a close adaptation of two
  sibling v2 apply scripts in the same repo. The integrator should run the
  bare dry-run first, which validates the package and prints the plan
  without opening a database connection.
- RAPIDS 1129CB / 150h RTI assignment is taken from the build task as the
  governing requirement; no signed Appendix A copy for this occupation was
  present in `~/workspace/your_files/appendix-a-copies-20261224/` to
  cross-check against (that folder's copies cover the beauty programs).
