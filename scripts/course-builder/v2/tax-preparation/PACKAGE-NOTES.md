# Tax Preparation v2 — Package Notes (build evidence)

Built 2026-12-24 per `scripts/course-builder/v2/SPEC.md`. New course only; the old
course `tax-preparation-curriculum-review` (draft, 52 lessons, ~85.8 stated hours) is
not touched. New slug: `tax-preparation-v2-20261224`. No prices or funding changed.

## Duration arithmetic (sums EXACTLY to 150h)

| # | Module (slug) | Subject hours | Lesson minutes | Lessons |
|---|---|---|---|---|
| 1 | tax-foundations | 20 | 5 × 240 = 1,200 | 4 lessons + checkpoint |
| 2 | adjustments-deductions-and-standard-deduction | 16 | 4 × 240 = 960 | 3 lessons + checkpoint |
| 3 | tax-credits | 20 | 5 × 240 = 1,200 | 4 lessons + checkpoint |
| 4 | business-income-schedule-c | 18 | 4 × 270 = 1,080 | 3 lessons + checkpoint |
| 5 | capital-gains-rentals-and-other-schedules | 14 | 4 × 210 = 840 | 3 lessons + checkpoint |
| 6 | payroll-and-small-business-tax-basics | 10 | 3 × 200 = 600 | 2 lessons + checkpoint |
| 7 | due-diligence-ethics-and-circular-230 | 12 | 4 × 180 = 720 | 3 lessons + checkpoint |
| 8 | efile-process-rejects-and-amendments | 10 | 3 × 200 = 600 | 2 lessons + checkpoint |
| 9 | indiana-state-tax-overview | 6 | 2 × 180 = 360 | 1 lesson + checkpoint |
| 10 | supervised-practice-lab | 16 | 4 × 240 = 960 | 3 lessons (incl. simulation) + checkpoint |
| 11 | exam-and-season-readiness | 8 | 2 × 240 = 480 | review lesson + final exam |
| | **Total** | **150** | **9,000 min = 150.0h** | **40 lessons** |

requiredHours = 150; hoursBasis = "Program total 150h (platform programs table)".

Verification: `node scripts/course-builder/v2/verify-v2-package.mjs tax-preparation`
→ **ALL CHECKS PASSED** (40 lessons, 9,000 minutes = 150 hours, 1 simulation lesson,
40 workbook sections, 40 unique explain prompts). Minimum lesson content length
3,587 characters (standard: ≥2,500). Total quiz questions across the package: 293,
with **zero** verbatim question prompts repeated across lessons.

## Lesson → standard mapping

No Appendix A governs this program; each module serves the named subject of the
150-hour platform Tax Preparation program outline given in the task, and the
competency is the module's working skill:

- M1 Foundations → return architecture (gross income → AGI → taxable income → tax →
  credits → payments), filing status, dependent tests, income classification.
- M2 Adjustments/Deductions → Schedule 1 adjustments with caps/phase-outs; standard
  deduction vs. Schedule A with the 7.5% medical floor and SALT cap; tax computation
  methods and QBI placement.
- M3 Credits → credit ordering; CTC/ACTC/ODC (Schedule 8812); EIC gates, investment
  cliff, tie-breakers; AOTC/LLC coordination; PTC reconciliation (Form 8962).
- M4 Business → Schedule C reconciliation and COGS; SE tax 15.3% worked end to end
  (92.35% factor, 12.4%/2.9% split, half-SE adjustment); home office, depreciation,
  estimated-tax safe harbors (100%/110% of prior year, 90% of current year).
- M5 Schedules → capital gains/basis/holding periods, Schedule E rentals and passive
  loss rules, retirement/gambling/other schedule items.
- M6 Payroll → FICA/FUTA computation, trust-fund liability, Forms 941/940/W-2/W-3,
  deposit schedules, worker classification.
- M7 Ethics → PTIN rules and representation rights; Circular 230 (diligence, fees,
  conflicts, §10.21 advice duty); due diligence and Form 8867 (four requirements,
  knowledge requirement, 3-year retention).
- M8 E-File → Form 8879 authorization chain, acknowledgments, perfection period,
  reject families, Form 1040-X amendments, Form 4868 extensions.
- M9 Indiana → IT-40 from federal AGI, January 1 county-tax rule, IT-40PNR,
  reciprocity and other-state credit — all state figures verified against the
  Indiana DOR's current-year materials.
- M10 Practice Lab → intake/interview, the due-diligence simulation, quality review
  and client explanation, each with a checkpoint.
- M11 Readiness → season-verification routine (IRS inflation release, SSA wage base,
  Indiana DOR booklet) and the comprehensive final exam.

## Final exam sampling (48 questions, no verbatim reuse of lesson quiz questions)

Foundations 5 · Adjustments/Deductions 5 · Credits 8 · Business/SE 7 ·
Capital/Rentals/Schedules 7 · Payroll 4 · Ethics/Due Diligence 5 · E-File 4 ·
Indiana 2 · Season Readiness 1 = 48. Verified programmatically: 0 exam prompts
match any lesson quiz prompt verbatim, and no quiz prompt repeats across lessons.

## Workbook dedupe evidence

40 sections (one per lesson, same order, pdfPage 1–40 sequential). Unique prompts:
explain 40/40, practice 40/40, scenario 40/40 = **120 unique prompts**, plus 40
unique 5-item checklists. Every prompt names its own section's topic (return drills,
calculation worksheets, ethics scenarios) — no generic template prompts. Each
section's teaching text is ≥600 characters and names the section's own key terms.

## Simulation lessons

Exactly 1, as tasked:

- `tax-v2-lab-02-simulation-due-diligence` (Module 10) — type `simulation`,
  `{ "simulator": "scenario-sim", "simId": "tax-preparation-practice-lab" }`,
  with full teaching content (the due-diligence interview procedure the lab
  rehearses), 6 key terms, 3 objectives, and a 5-question quiz.

**Note (integrator-supplied config):** the `tax-preparation-practice-lab`
scenario-sim configuration does not yet exist in `lib/lms/simulations/index.ts`;
the lesson names the simId only, per SPEC. The integrator must author/register
that config before the apply script's `resolveSimulation` call can succeed with
`--apply`. The package verifier's known-sim list check passed in this build, but
the runtime registry is the integrator's step.

## Content rules honored

- Year-specific figures (standard deduction amounts, SALT cap, EIC parameters,
  wage base, Indiana rate/county rates, credit amounts) are taught structurally
  and labeled "for the current filing season — verify against the IRS annual
  inflation release" (or the Indiana DOR booklet for state figures). Example
  figures in worked examples are explicitly labeled as examples. Durable,
  verifiable rules are stated with numbers: SE tax 15.3% (12.4% + 2.9%) with the
  92.35% factor worked step by step, Form 8867 due-diligence steps, estimated-tax
  safe harbors, 3-year record retention, $3,000 capital-loss limit, 27.5-year
  residential rental depreciation, FUTA on the first $7,000.
- No lesson promises e-filing capability or specific-year filing: Module 8 teaches
  the e-file process and states plainly that the platform's own e-file
  authorization/EFIN/season is not promised by this course, and Module 7/10 teach
  that overstating the filing channel is a misrepresentation.
- Lessons state the competence boundary honestly: a passing quiz/exam score does
  not by itself establish practical competence or confer a credential or PTIN.

## Assumptions / not verified

- `programSlug` is set to `tax-preparation`: there is no `data/programs/` file for
  tax preparation in this repo (checked), so no program-page correction was
  applicable or made. The apply script copies `program_id` from the old course
  row, so the slug in course.json is metadata only.
- Old-course state (draft, 52 lessons, ~85.8 stated hours) and the 150-hour
  program total are taken from the task brief; the database was not queried and
  the apply script was not run (per task instructions).
- Database column names in the apply script follow SPEC.md's mapping exactly;
  they were not verified against a live schema in this build.
