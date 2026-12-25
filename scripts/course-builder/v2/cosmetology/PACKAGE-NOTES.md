# Cosmetology / Hair Stylist v2 — Package Notes

Built 2026-12-24 per `scripts/course-builder/v2/SPEC.md` and the defect work order in
`~/workspace/beauty-workbooks-review-20261224/review-cosmetology.md`.

- **New course slug:** `cosmetology-apprenticeship-v2-20261224`
- **Old course (untouched):** `cosmetology-apprenticeship-complete-20261013`
- **Occupation:** Hair Stylist, RAPIDS 0096HY, hybrid; term 2,000–2,500 hours; **RTI = 154 hours**
- **Lessons:** 55 · **Workbook sections:** 55 (one per lesson, same order) · **Quiz questions:** 368

## ⚠ Missing Appendix A — flagged, not fabricated

**No Appendix A (RAPIDS-approved work process schedule / RTI outline) for occupation 0096HY
exists anywhere** — not in the repo, not in the signed-standards copies folder, not in the
review materials (verified by the Dec 24 review and re-checked for this build). Therefore:

- Alignment to the *registered standard itself* cannot be verified. This package is aligned
  instead to (a) the registered program data on file (154 RTI hours, 2,000–2,500-hour hybrid
  term) and (b) the **Indiana State Board of Cosmetology subject areas** for the cosmetology
  curriculum, which is a proxy, not a substitute.
- The 154-hour distribution across the ten subjects below is the distribution directed in
  the build task, **not** a distribution read from a signed Appendix A. If a signed Appendix A
  is later located, module hours must be re-checked against it and this package revised.
- No competency counts, wage steps, or appendix language are claimed anywhere in the package,
  because there is no appendix to claim them from.

## Duration arithmetic (proof of 154h exactly)

| # | Module (subject) | Subject hours | Lesson minutes | Lessons |
|---|---|---|---|---|
| 1 | Infection Control & Safety | 16 | 960 | 5 |
| 2 | Anatomy & Physiology incl. Electricity & Light Therapy | 20 | 1,200 | 6 |
| 3 | Hair Theory, Scalp & Hair Analysis | 14 | 840 | 5 |
| 4 | Haircutting & Hair Styling | 24 | 1,440 | 7 |
| 5 | Chemical Services — Color, Perm, Relaxer | 32 | 1,920 | 11 |
| 6 | Skin, Facials & Makeup Basics | 10 | 600 | 4 |
| 7 | Nail Care Basics | 8 | 480 | 4 |
| 8 | Business, Professional Development & Client Care | 12 | 720 | 5 |
| 9 | Indiana Laws & Rules | 8 | 480 | 3 |
| 10 | State Board Exam Preparation | 10 | 600 | 5 |
| | **Total** | **154** | **9,240 min = 154.0h** | **55** |

Per-lesson minutes are in each `lessons/*.json` (`durationMinutes`) and in `course.json`'s
module map; the apply script re-verifies every module sum and the course total before it
will write anything. This cures the review's headline defect (old course: 249 stated
minutes = 4.15h against the 154h obligation).

## Lesson → standard mapping

No Appendix A exists (see flag above), so each module is mapped to the Indiana State Board
of Cosmetology subject area it serves:

| Module | Indiana board subject area served |
|---|---|
| 1 Infection Control & Safety | Sanitation / infection control; OSHA safety |
| 2 Anatomy & Physiology incl. Electricity & Light Therapy | Anatomy & physiology; electricity and light therapy (**entirely absent from the old course — built in full here**) |
| 3 Hair Theory, Scalp & Hair Analysis | Hair and scalp theory, analysis and disorders; shampooing |
| 4 Haircutting & Hair Styling | Haircutting (elevation, named cuts); hairstyling, thermal styling, wet styling |
| 5 Chemical Services | Hair coloring and chemical texture services, taught as full technique (see below) |
| 6 Skin, Facials & Makeup Basics | Skin care, facials, makeup |
| 7 Nail Care Basics | Nail structure, manicure and pedicure services |
| 8 Business, Professional Development & Client Care | Salon management, client consultation, professional development |
| 9 Indiana Laws & Rules | Indiana cosmetology law (IC 25-8), Board rules (820 IAC), licensure pathway |
| 10 State Board Exam Preparation | Theory-examination preparation; program practical-demonstration readiness |

## Defects from the review that this build cures

- **Hours:** 249 min → 9,240 min (154h), proved above.
- **Physiology & Electricity subject had ZERO lessons:** Module 2 (20h, 6 lessons) builds
  skeletal/muscular, nervous/circulatory, skin histology, electricity (currents, units,
  circuits, GFCI) and light/electrical modalities (galvanic polarity, high frequency,
  infrared/UV) in full. Instructional chemistry (bonds, pH in practice, oxidation/reduction)
  is built in Modules 3 and 5.
- **Chemical technique was recognition/stop-rules only:** now taught with numbers —
  color levels 1–10 and contributing pigment; developer volumes 10/20/30/40 by levels of
  lift; mixing ratios 1:1 / 1:1.5 / 1:2 with worked gram/ounce calculations; processing
  times (permanent 30–45 min, demi 20–25, lightener checked every 5–10 min to a pigment
  endpoint); gray protocol (≥50% natural series, 20 vol, gray first, pre-softening);
  perm rod selection by wrap count (one size smaller than target), lotion pH bands
  (alkaline 9.0–9.5, acid-balanced ~7.8–8.2), test curls, rinse ~5 min / neutralize ~5 min;
  relaxer strengths (mild/regular/super), thio (pH ~9–10) vs. hydroxide (pH 12–14,
  lanthionization) compatibility law, 10–20 min watched processing, neutralizing shampoo
  to a clear indicator. Haircutting likewise: 0°/45°/90°/180° elevations and the four named
  cuts, guard lengths in inches, thermal temperature bands.
- **Workbook duplication (old: 120 prompts, 35 unique):** see dedupe evidence below.
- **Final assessment drew from only 3 of 41 lessons:** the new final exam is 48 freshly
  authored questions sampled across **all ten modules** (next section).
- **Checkpoint filler / recycled quizzes:** every checkpoint here has its own authored
  review content and 10 fresh questions; no quiz prompt is repeated anywhere in the course
  (verified programmatically — 368 questions, 368 unique prompts).

## Final exam sampling (48 questions, freshly authored, none reused from lesson quizzes)

| Module | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Questions | 5 | 6 | 4 | 8 | 10 | 3 | 3 | 3 | 3 | 3 |

Roughly proportional to module hours (16/20/14/24/32/10/8/12/8/10). The sampling table is
also published inside the exam lesson itself so candidates can read their results
diagnostically.

## Dedupe evidence

- **Workbook:** 55 sections × 7 prompt strings (explain + practice + scenario + 4 checklist
  items) = **385 prompt strings, 385 unique** (programmatically verified; old workbook:
  120 prompts, 35 unique). Every prompt is written for its section's specific topic.
- **Lessons:** 55 unique content bodies (verified: no duplicates); every lesson ≥2,500
  characters of content, ≥5 key terms, ≥3 objectives, ≥5 quiz questions; checkpoints ≥10
  questions each; final exam 48 questions.
- **Quiz bank:** 368 questions, all prompts unique across the whole course (no verbatim
  reuse between lessons, checkpoints and the final — the old course's core recycling defect).

## Simulation lessons (exactly 3, per task)

| Lesson slug | simulator | simId | Status |
|---|---|---|---|
| `cosmetology-business-04-salon-client-simulation` | `scenario-sim` | `cosmetology-salon-client-lab` | Existing (registered in `lib/lms/simulations/cosmetology-simulation.ts`) |
| `cosmetology-chemical-04-color-formulation-simulation` | `scenario-sim` | `cosmetology-color-formulation-lab` | **New — integrator registers** |
| `cosmetology-cutting-06-station-3d-simulation` | `beauty-station-3d` | `cosmetology-station-3d` | **New 3D station — integrator builds** |

Each carries full teaching content, objectives, key terms and a 5-question quiz; the lesson
content teaches the underlying procedure the simulation rehearses (formulation math for the
color lab; sectioning/station/thermal-target work for the 3D station).

## Program page fixes made (`data/programs/cosmetology-apprenticeship.ts`)

Per review-cosmetology.md §3 — claims corrected to what the course actually teaches and to
the real Indiana exam format. **Prices and funding statements were not changed.**

1. Outcome "Pass Indiana cosmetology theory and practical exams" → theory (written)
   examination only, noting Indiana has **no separate state practical exam**, plus
   completion of the program-administered final practical demonstration.
2. Same correction in the Months 11–12 weekly-schedule milestone.
3. Training Phase 4 lab competency "Pass practice practical exam" → "Complete the
   program-administered final practical demonstration."
4. Curriculum topic **"Extensions and weaves" removed** (not taught in this course) →
   replaced with "Hair and scalp analysis" (Module 3).
5. Curriculum topic **"Waxing and hair removal" removed** (not taught in this course) →
   replaced with "Skin analysis and Fitzpatrick skin types" (Module 6).
6. "Chemical straightening and perms" was **kept**: the review flagged the page for
   promising chemical texture the old course did not teach; the v2 course teaches chemical
   texture in full (Module 5), so the claim is now true.
7. **"Barbering crossover":** the task brief said the page claims a barbering crossover as
   included. No barbering claim exists in the current file (searched: no occurrence), so
   there was nothing to remove; noted here so the discrepancy is on record.

## Shared-file changes needed (integrator — these files were NOT edited)

1. **Register the new scenario simulation** `cosmetology-color-formulation-lab`
   (`scenario-sim`) in `lib/lms/simulations/index.ts` / registry, with its scenario config.
2. **Build and register the new 3D station simulation** `cosmetology-station-3d`
   (`beauty-station-3d`) in the simulation registry, and ensure the learner interaction
   route surfaces the `beauty-station-3d` simulator key the way it surfaces
   `scenario-sim`.
3. **Database constraint — workbook prompts:** production
   `digital_workbook_sections.prompts` carries a CHECK requiring a JSON **array of exactly
   3** (migration `20261028003222`). The v2 package's prompts are an **object**
   (`{explain, checklist[], practice, scenario}`, plus `teaching` added by the apply
   script). A migration relaxing that CHECK (or a transform decision) is required before
   `apply-cosmetology-v2.ts --apply` inserts workbook sections.
4. **Database constraint — `course_lessons.hour_category`:** migration
   `20260413000100` added a CHECK limiting `hour_category` to a fixed enum
   (`didactic/practical/…`). This package follows SPEC.md and stores the RTI subject name
   (e.g. "Chemical Services — Color, Perm, Relaxer"). The integrator should verify the
   current production constraint state and relax it if it is still in force.
5. **`lesson_type` enum:** the canonical enum (`20260402000006`) lists
   `lesson/quiz/checkpoint/lab/assignment/exam/certification` — it has no `simulation`
   value. The apply script writes `lesson_type` from the package `type`, so `simulation`
   lessons need the enum extended (or a mapping decision) before applying.

## Assumptions and unverified items (named plainly)

- **Workbook source file missing:** the task pointed to
  `lib/lms/workbook-teaching/prestige-elevation-cosmetology.json` for voice/topics; that
  file does **not exist** in the repo (only esthetics and nail-technology files are there).
  Voice and topics were taken instead from the extracted production workbook sections and
  course text in `~/workspace/beauty-workbooks-review-20261224/` (`cosmetology.md`,
  `raw/sections-cosmetology.json`, `raw/lessons-course-cosmetology.json`).
- **Apply script not run** (per task): it was written to SPEC and dry-run-validated only
  at the package level (its built-in duration/section validation mirrors the build checks
  below). The DB writes, freeze-snapshot behavior and constraint items 3–5 above must be
  verified by the integrator in a dry-run/staging pass before `--apply` against production.
- Technical parameters (developer volumes, ratios, times, temperatures, guard lengths,
  pH bands, Fitzpatrick scale, IC 25-8-9-3 eligibility, 820 IAC, four-year renewal) are
  standard published cosmetology curriculum values as reflected in the reviewed course
  materials and Indiana sources cited there; they were not re-verified against a live
  PSI/PLA page during this build.
- `digital_workbooks.cover_image` in the apply script points at the existing repo asset
  `/images/courses/prestige-cosmetology.webp`.

## Build verification (run at build time)

- 55 lesson files parse as JSON; every lesson: content ≥2,500 chars, ≥5 key terms,
  ≥3 objectives, quiz ≥5 questions (checkpoints ≥10, final exam 48), 4 choices per question.
- Module minute sums equal subject hours × 60 for all 10 modules; course total 9,240 min.
- Workbook: 55 sections; teaching ≥600 chars each; 385/385 prompt strings unique.
- No lesson content body duplicated; no quiz prompt repeated anywhere in the course.

## Addendum — Orientation & Program Foundations (2026-12-24, owner directive)

The v2 course as applied had no orientation unit, so the orientation work two
students completed in the old course had no counterpart to carry credit into.
Per Elizabeth's directive (Dec 24, 2026 — "add orientation to the new course
but they don't have to do it because they already did it"):

- New module `cosmetology-orientation-program-foundations` ("Orientation &
  Program Foundations") inserted at the head of the course (order_index 0;
  existing modules keep order_index 1–10, untouched) with four lessons:
  `cosmetology-orientation-01-welcome`, `-02-licensing-pathway`,
  `-03-ethics-conduct-apprenticeship`, `-04-checkpoint` (checkpoint, 10
  questions). Licensing content states the corrected law exactly as Module 9
  states it (IC 25-8-9-3: 17 / tenth grade / good moral character; Board →
  820 IAC; PLA administers; PSI examines; four-year renewal).
- Applied by `scripts/apply-cosmetology-orientation.ts` (dry-run default),
  which also pins the module/lessons into the published v1 version.
- Orientation carries **no RTI subject hours**: the 154-hour subject build
  above is unchanged, and the orientation lessons are authored with
  durationMinutes 0 so the platform's own metrics recompute keeps
  courses.duration_hours at exactly 154.0. Orientation is program
  onboarding ahead of the RTI subjects, not RTI subject time.
- **Credit:** Logan Hood and Reese Ewing are recorded complete on all four
  orientation lessons with their original old-course completion timestamps
  and time spent, a passing checkpoint score (100, their recorded result),
  and the orientation module marked completed in student_module_progress.
  No other new-course lesson (including Module 9's licensing lesson) is
  credited to them, and no other student's records were written.
- Workbook: unchanged — sections remain the 55 subject lessons; orientation
  has no workbook sections (flagged follow-up if the owner wants them).
