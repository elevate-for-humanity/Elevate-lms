# PACKAGE NOTES — Nail Technician / Manicurist v2 (RAPIDS 2090CB)

Built 2026-12-24. New course slug: `nail-technician-apprenticeship-v2-20261224`.
Old course `nail-technician-apprenticeship` is untouched; the apply script freezes it
as a published v1 (if it has no published version) before inserting the new course.

## CORRECTION RECORD — the signed standard governs (read this first)

This package was first tasked against the Dec 24, 2026 review
(`~/workspace/beauty-workbooks-review-20261224/review-nail.md`), which reported the
Manicurist standard as **7 competencies / 200 RTI hours**. That finding is **wrong
against the signed document**. The integrator extracted and read the signed Appendix A
in the July 10, 2025 Revised Standards PDF
(`2Exclusive LLC Rev Stds Cover Page Complete 071020245 Approved.pdf`, Manicurist
Appendix A, pp. A-2–A-7) line by line:

- Term paragraph: *"Competency Based (19 Competencies), supplemented by the minimum
  required 210 hours of related instruction."*
- Work Process Schedule lists **19 competencies, A–S**.
- Related Instruction Outline lists **12 subjects totaling 210 hours** (table below).
- Wage schedule: mentor $15.00; start $7.50; $8.00 at 4 competencies; $8.50 at 8;
  $9.00 at 12; $10.00 at 16; $15.00 at 19. Probation 500 hours; ratio 1:1.

**This package is built to the signed standard: 19 competencies, 210 hours.**
The review's 7/200 figures appear to come from the unsigned June 26, 2025 packet
(`2Exclusive llc-2_Rev_Occ-Add_2025-06-26.pdf`), whose Manicurist section differs —
that packet was superseded by the July 10, 2025 approved revision. The program page's
"19 competencies / 210 hours" claims were therefore **correct and were NOT changed**.

**210-vs-200 discrepancy (noted, not resolved here):** a RAPIDS RTI-provider row shows
200h for provider 208029. The signed Appendix A (210h) governs this course. If RAPIDS
provider data and the signed standards disagree, that is a sponsor/RAPIDS records item
for Elizabeth — flagged here, not silently harmonized.

The review's other defects were real and are cured: all-null durations (now summing to
exactly 210h), missing gel systems, missing pedicuring, missing nail structure & growth
(all built in full — see mapping), recycled quiz questions and templated workbook
prompts (see dedupe evidence).

## Duration arithmetic (proof: 210h exactly)

One module per signed RTI subject. Lesson minutes sum exactly to subjectHours × 60
per module (machine-validated at build time):

| # | Module (signed RTI subject) | Hours | Minutes | Lessons |
|---|---|---|---|---|
| 1 | Introduction & Sanitation | 5 | 300 | 2 |
| 2 | History & Overview of Nail Technology | 10 | 600 | 3 |
| 3 | Sanitation, Disinfection, & State Board Regulations | 40 | 2,400 | 6 |
| 4 | Nail Anatomy & Disorders | 25 | 1,500 | 5 |
| 5 | Proper Use of Tools: Clippers, Buffers & Cuticle Pushers | 5 | 300 | 2 |
| 6 | Manicure & Pedicure Techniques | 20 | 1,200 | 6 |
| 7 | Nail Art & Specialty Services | 30 | 1,800 | 8 |
| 8 | Business & Career Preparation | 10 | 600 | 3 |
| 9 | Salon Business Management & Retailing | 5 | 300 | 2 |
| 10 | Client Relations & Customer Retention | 5 | 300 | 2 |
| 11 | Resume Building & Portfolio Development | 10 | 600 | 3 |
| 12 | Final Review & Virtual Practical Demonstration | 45 | 2,700 | 5 |
| | **TOTAL** | **210** | **12,600** | **47** |

Note on the repo file: `lib/compliance/appendix-a-standards.ts` already carries the
correct signed values for Manicurist (19 competencies, 210 hours, this same 12-subject
outline, and the correct wage milestones) — it agrees with the signed PDF and needed
no correction. (An earlier task draft claimed the repo file summed to 210 against a
signed 200; per the correction above, 210 is the signed figure.)

## Lesson → standard mapping

Competencies A–S are all taught. Primary placements:

- **A** (clean/sanitize tools & environment) — Module 1 lesson 01; Module 3 (whole);
  station sim (lesson 10).
- **B** (cuticle prep) — manicure lesson 20; consultation lesson 19.
- **C** (prepare nails in soapy water) — manicure lesson 20 (soak discipline).
- **D** (rotary abrasive wheels / e-file) — lesson 30 (speeds by task, rings of fire).
- **E** (wrapping & repair) — lesson 26 (tips, wraps, repair decisions).
- **F** (extend with powder, solvent & paper forms) — lesson 25 (ratio, beads, apex, forms).
- **G** (remove polish) — lesson 20 (press-and-pull removal); gel removal in lesson 27.
- **H** (shape/smooth ends) — lessons 17, 20 (grit ladder, shaping).
- **I** (undercoat & polish) — lesson 20 (base/color/top, three-stroke method).
- **J** (roughen surfaces, abrasive wheel) — lesson 30 (surface prep limits).
- **K** (powdered polish & buffer) — lesson 29 (dip systems + buffing finish).
- **L, M** (inventories & client records) — lesson 36.
- **N** (schedule appointments, accept payments) — lesson 36.
- **O, P** (assess hands, remove dead skin, massage) — lessons 19, 21, 22.
- **Q** (advise clients on nail care) — lesson 38.
- **R, S** (promote/sell products) — lessons 36, 38 (ethical retail).

Defect-cure placements required by the task: **PEDICURING in full** inside Manicure &
Pedicure Techniques (lesson 21: full procedure, water 96–101°F, diabetic precautions,
contraindications incl. same-day referral for a hot swollen leg). **GEL systems in
full** inside Nail Art & Specialty Services (lesson 27: hard/soft/gel-polish/polygel,
cure times 30–60s LED polish / ~60s builder, lamps 36–48W at 365–405 nm, under-cure
signs, application & 10–15 min soak-off removal; plus gel sim lesson 28).
**NAIL STRUCTURE & GROWTH in full** inside Nail Anatomy & Disorders (lesson 12:
matrix, plate ~100 layers, bed, lunula, eponychium vs. cuticle, hyponychium; growth
~3 mm/mo fingers, ~1 mm/mo toes; disorders vs. diseases with refer-out rules in
lessons 14–15).

## Simulation lessons (exactly 3)

| Lesson | Simulator | simId | Status |
|---|---|---|---|
| nail-v2-10-sim-nail-station-lab | scenario-sim | nail-station-lab | existing |
| nail-v2-28-sim-gel-system-lab | scenario-sim | nail-gel-system-lab | **new — integrator registers** |
| nail-v2-23-sim-nail-station-3d | beauty-station-3d | nail-station-3d | **new 3D — integrator builds** (targets taught in the lesson: nail plate, cuticle, cleanliness zones, used-tool container) |

## Dedupe evidence

- Workbook: 47 sections, one per lesson, pdfPage 1–47 sequential. Prompts: 47 explain
  + 47 practice + 47 scenario = **141 topic-specific prompts, all unique**, plus
  **238 checklist items, all unique** — 379 unique prompt strings total, zero
  duplicates (machine-checked at build time across all four prompt kinds). No generic
  template prompts.
- Lessons: 47 unique content bodies (machine-checked: no duplicated contentHtml).
  346 quiz questions total (167 lesson, 15 simulation, 120 checkpoint, 44 final exam).
- Final exam: 44 questions, **none reused verbatim** from lesson/checkpoint quizzes
  (machine-checked set intersection = empty), sampled across all modules roughly
  proportional to hours: M1 2, M2 3, M3 8, M4 5, M5 2, M6 5, M7 8, M8 2, M9 2,
  M10 2, M11 1, M12 4.
- Every lesson/simulation: ≥2,500 characters of content (checkpoints and the exam
  also meet the floor), ≥5 key terms, ≥3 objectives, ≥5 quiz questions; checkpoints
  ≥10 questions; passing score 80 throughout.

## Program page fixes (data/programs/nail-technician-apprenticeship.ts)

- The 19-competency / 210-hour claims were **verified correct** against the signed
  Appendix A and left unchanged (including `hoursBreakdown.onlineInstruction: 210`).
- The page carried **no wage schedule at all** — that was the actual page error.
  Added the signed schedule to the `schedule` field and the "Do I get paid?" FAQ:
  mentor $15.00, start $7.50, $8.00 @ 4, $8.50 @ 8, $9.00 @ 12, $10.00 @ 16,
  $15.00 @ 19 competencies; probation 500 hours; ratio 1:1.
- Prices and funding were not touched ($6,000 self-pay stands as published).

## Shared-file changes needed (integrator)

1. **Register the gel simulation**: add `nail-gel-system-lab` (scenario-sim) to
   `lib/lms/simulations/index.ts` / `lib/simulations/registry.ts` with scenarios for
   gel system selection, cure timing and safe removal, matching lesson
   `nail-v2-28-sim-gel-system-lab`.
2. **Build the 3D simulation**: `nail-station-3d` for the `beauty-station-3d`
   simulator, with targets: nail plate (and its zones), cuticle vs. eponychium,
   cleanliness zones (clean/service/dirty), used-tool container — as taught in
   lesson `nail-v2-23-sim-nail-station-3d`.
3. **Workbook prompts format**: production `digital_workbook_sections.prompts` has a
   CHECK constraint (`jsonb_typeof(prompts)='array' AND jsonb_array_length(prompts)=3`,
   migration 20261028003222) and no `teaching` column. The SPEC workbook format is an
   object `{explain, checklist[], practice, scenario}`. The apply script inserts the
   SPEC object (with `teaching` merged into the same JSON payload). The integrator
   must reconcile the constraint with the SPEC format before `--apply` (relax the
   CHECK, or map the object to the production shape) — the apply will fail on that
   constraint as production currently stands.
4. No change needed to `lib/compliance/appendix-a-standards.ts` for Manicurist — it
   already matches the signed standard (see above).

## Assumptions / not verified

- The apply script was **not run** (per task: write files only, no production writes,
  no commit). Its dry-run path loads and validates the package locally only.
- Column names in the apply script follow SPEC §"Apply script" and the repo's
  migration schemas (`course_versions.version_number/is_published` per
  20260403000001; `course_version_modules`/`course_version_lessons` link tables).
  `digital_workbooks.cover_image` and `source_library_id` are NOT NULL in the base
  migration and are not set by the apply script — the integrator should confirm
  current production defaults/columns before `--apply`.
- Indiana licensure facts are stated conservatively in lessons (450-hour conventional
  school route; PLA/State Board as licensing authority) with an explicit instruction
  to verify the current exam vendor, format and passing score from current PLA
  candidate information; those administrative details were not re-verified against a
  live PLA page in this build.
- Product numbers taught (cure times, ratios, speeds, dilutions) are stated in the
  lessons as training standards with "manufacturer's instructions govern" language,
  per the course-build standard.
- The June 26, 2025 packet vs. July 10, 2025 approved revision discrepancy (7/200 vs.
  19/210) is recorded above; this package follows the signed July 10, 2025 document
  per the integrator's line-by-line extraction. If Elizabeth's RAPIDS record shows
  otherwise, the sponsor record — not this package — is where that gets resolved.
