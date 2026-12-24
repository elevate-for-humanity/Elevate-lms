# CDL v2 Package — Build Notes (Dec 24, 2026)

Package: `scripts/course-builder/v2/cdl/` · Apply script: `scripts/apply-cdl-v2.ts`
New course slug: `cdl-v2-20261224` · Old course (untouched): `cdl-training`
Standard: FMCSA Entry-Level Driver Training (ELDT) theory curriculum,
49 CFR Part 380 Appendix A (Class A/B as applicable); behind-the-wheel
proficiencies per Appendix B. requiredHours = 160;
hoursBasis = "Program total 160h; theory curriculum per FMCSA ELDT, 49 CFR 380 Appendix A".

Verification: `node scripts/course-builder/v2/verify-v2-package.mjs cdl`
→ **ALL CHECKS PASSED** (53 lessons, 9,600 minutes = 160 hours, 1 simulation
lesson, 53 workbook sections).

## Duration arithmetic (lesson minutes → subject hours → required total)

| Module | Subject hours | Lesson minutes (sum) | Lessons (slug suffix : minutes) |
|---|---|---|---|
| Orientation, CDL Requirements & the ELDT Rule | 8h | 480 | orientation-01 120 + orientation-02 120 + orientation-03 120 + orientation-checkpoint 120 |
| Vehicle Systems & Pre-Trip Inspection | 20h | 1,200 | pretrip-01 180 + pretrip-02 180 + pretrip-03 180 + pretrip-04 180 + pretrip-05 (simulation) 180 + pretrip-06 180 + pretrip-checkpoint 120 |
| Basic Vehicle Control & Shifting | 14h | 840 | control-01 180 + control-02 180 + control-03 180 + control-04 180 + control-checkpoint 120 |
| Safe Driving Practices & Hazard Perception | 18h | 1,080 | safe-01 180 + safe-02 180 + safe-03 180 + safe-04 180 + safe-05 180 + safe-checkpoint 180 |
| Hours of Service & Fatigue Management | 10h | 600 | hos-01 120 + hos-02 150 + hos-03 120 + hos-04 90 + hos-checkpoint 120 |
| Cargo Handling, Weight & Securement | 12h | 720 | cargo-01 150 + cargo-02 180 + cargo-03 150 + cargo-04 120 + cargo-checkpoint 120 |
| Driving in Special Conditions | 14h | 840 | conditions-01 150 + conditions-02 180 + conditions-03 180 + conditions-04 210 + conditions-checkpoint 120 |
| Health, Wellness & Whistleblower/Coercion Rules | 6h | 360 | health-01 120 + health-02 120 + health-03 60 + health-checkpoint 60 |
| Trip Planning, Maps & Documentation | 8h | 480 | trip-01 150 + trip-02 150 + trip-03 60 + trip-checkpoint 120 |
| Behind-the-Wheel Range & Public Road (supervised, in-person) | 40h | 2,400 | btw-01 600 + btw-02 480 + btw-03 600 + btw-04 480 + btw-checkpoint 240 |
| CDL Skills & Knowledge Exam Preparation | 10h | 600 | exam-01 180 + exam-02 180 + exam-final (exam) 240 |
| **Total** | **160h** | **9,600 min = 160.0h** | **53 lessons** |

Module subjectHours sum: 8+20+14+18+10+12+14+6+8+40+10 = **160 = requiredHours**. ✔
Phase split taught in Lesson 1: 110h theory (Modules 1–9) + 40h BTW (Module 10)
+ 10h exam preparation (Module 11) = 160h.

## Lesson → standard mapping (49 CFR Part 380, Appendix A theory units; Appendix B for BTW)

| Module | Appendix A units served |
|---|---|
| 1. Orientation, CDL Requirements & the ELDT Rule | A1 Orientation; A29 Medical Requirements (intro); license classes/endorsements framework |
| 2. Vehicle Systems & Pre-Trip Inspection | A2 Control Systems/Dashboard; A3 Pre- and Post-Trip Inspections; A7 Coupling and Uncoupling; A18 Identification and Diagnosis of Malfunctions; A19 Roadside Inspections |
| 3. Basic Vehicle Control & Shifting | A4 Basic Control; A5 Shifting/Operating Transmissions; A6 Backing and Docking |
| 4. Safe Driving Practices & Hazard Perception | A8 Visual Search; A9 Communication; A10 Distracted Driving; A11 Speed Management; A12 Space Management; A15 Hazard Perception; A17 Railroad-Highway Grade Crossings |
| 5. Hours of Service & Fatigue Management | A22 Hours of Service Requirements; A23 Fatigue and Awareness |
| 6. Cargo Handling, Weight & Securement | A20 Handling and Documenting Cargo (incl. weight limits, securement per 49 CFR 393 Subpart I, hazmat awareness) |
| 7. Driving in Special Conditions | A13 Night Operation; A14 Extreme Driving Conditions; A16 Skid Control/Recovery, Jackknifing, and Other Emergencies |
| 8. Health, Wellness & Whistleblower/Coercion Rules | A26 Whistleblower/Coercion; A28 Drugs/Alcohol; A29 Medical Requirements |
| 9. Trip Planning, Maps & Documentation | A27 Trip Planning; A25 External Communications; A20 documentation duties; A21 Environmental Compliance Issues (spill/fuel handling awareness in cargo & documentation lessons) |
| 10. Behind-the-Wheel Range & Public Road | Appendix B BTW range proficiencies (pre-trip, coupling, basic control, backing) and public-road proficiencies — **supervised, in-person only; every BTW lesson is labeled as such and states that no BTW hour is earned online and no proficiency is signed off from a quiz** |
| 11. CDL Skills & Knowledge Exam Preparation | Program-level assessment module: state knowledge battery (General Knowledge 50 / Air Brakes 25 / Combination 20, 80% pass) and the three-segment skills test; not an Appendix A unit |

Key numbers taught with worked examples, per the build order: HOS 11/14/70-in-8
with worked window, split-sleeper (7/3, 8/2), and rolling-recap computations;
full itemized pre-trip sequence; air brake test limits (2 psi/min single,
3 psi/min combination, warning before 60 psi, pop-out 45–20 psi, cut-out
120–125 psi); stopping-distance math (perception 142 ft + reaction 61 ft +
lag ~32 ft + braking ~184 ft ≈ 419 ft at 55 mph, square-law scaling);
weight limits (80,000 gross / 20,000 single / 34,000 tandem, bridge formula,
slide adjustments); securement (aggregate WLL ≥ 50% of cargo weight, tie-down
counts by length under 393.110, 0.8g/0.5g performance criteria).

## Simulation lessons (exactly 1)

| Lesson | simulator | simId |
|---|---|---|
| `cdl-pretrip-05-air-brake-tests` — "The Air Brake Test: Leaks, Warnings, and Spring Brakes (Simulation Lab)" | `scenario-sim` | `cdl-pre-trip-inspection-lab` |

The simId is integrator-supplied and already registered
(`lib/lms/simulations/cdl-pre-trip-inspection-simulation.ts`, indexed in
`lib/lms/simulations/index.ts`, and listed in `lib/simulations/registry.ts`).
The lesson carries full teaching content for the complete pre-trip / air-brake
test sequence the lab rehearses, plus objectives, 6 key terms, and a 5-question
quiz, per SPEC. The apply script resolves the full config through
`scripts/course-builder/v2/sim-registry.ts` (`resolveSimulation`) into
`content_json.experience.simulation`; the package never copies a config.

## Dedupe evidence

- Workbook: 53 sections (one per lesson, same order, pdfPage 1–53 sequential).
  Unique prompts: **53 explain + 53 practice + 53 scenario = 159 unique text
  prompts**, plus 53 unique 4+-item checklists. No generic template prompts;
  every prompt names its section's topic (log-book exercises, inspection
  drills, trip plans, securement plans, scale tickets, etc.). Verified by the
  package verifier and by the build script's uniqueness assertions.
- Lessons: no two lessons share identical content (hash-checked by the
  verifier). All lesson/simulation content ≥ 2,500 chars; checkpoints/exam
  ≥ 400 chars per SPEC floors.
- Final exam (`cdl-exam-final`): **44 questions**, sampled across all modules
  roughly proportional to module hours — M1: 3, M2: 6, M3: 4, M4: 6, M5: 3,
  M6: 4, M7: 4, M8: 2, M9: 3, M10: 5, M11: 4 — and **no question reuses a
  lesson quiz question verbatim** (asserted in the build script; one
  near-duplicate found and reworded during the build).
- Checkpoints: one per module (11), each with 10 questions drawn from its
  module (the BTW checkpoint is a proficiency-record review conference and
  says so plainly).

## Program page fix (data/programs/cdl-training.ts)

- `hoursBreakdown` summed to 190 (40+120+20+10) against a 160-hour program;
  corrected to the v2 structure: onlineInstruction 110, handsOnLab 40,
  examPrep 10, careerPlacement 0 (sum = 160).
- Removed the "OSHA 10 General Industry" credential entry: it is not part of
  the CDL/ELDT standard this program certifies and overstated the credential
  set. Prices and funding statements were NOT changed.

## Shared-file changes needed

None for the simulation (already registered — see above). Two schema-driven
mappings the integrator should be aware of (both handled inside
`scripts/apply-cdl-v2.ts`, no shared-file edit required):

1. `course_lessons.lesson_type` enum has no `simulation` value → simulation
   lessons are stored as `lesson_type = 'lab'` with the resolved simulation
   in `content_json.experience.simulation`.
2. `course_lessons.hour_category` is CHECK-constrained to a delivery-category
   enum (didactic/practical/…/exam) → the apply script stores
   didactic/practical/exam there and the module slug in `domain_key`. The
   ELDT subject name remains the package lessons' `hourCategory` field and
   the workbook sections' `unit`.

Also note: `digital_workbook_sections.prompts` is a jsonb array constrained
to exactly 3 entries, so the apply script stores `[explain, practice,
scenario]` per section (the HVAC workbook precedent). The workbook's
`teaching` text and `checklist` prompts live in `workbook.json` for the
workbook-teaching surface; if the integrator wants them in the DB as well,
that needs a schema decision outside this package.

## Assumptions / not verified

- The old course's current DB state (17 lessons, ~25.8 stated hours, published)
  is as given in the build order; the apply script reads the old course live
  and freezes it as published v1 only if no published version exists. The
  apply script was **not run** (per instructions) — not even in dry-run
  against the database; its dry-run mode is package-local by design.
- `digital_workbooks.cover_image` is NOT NULL with no package-supplied value;
  the apply script uses the program page's existing hero image path
  `/images/pexels/cdl.webp`, and `source_library_id` is set to the workbook
  slug (`cdl-training-workbook-v2`). Both are one-line changes in the script
  header/insert if the integrator prefers other values.
- A RAPIDS Appendix A for "Truck Driver, Heavy" (0980) exists in
  `~/workspace/your_files/appendix-a-copies-20261224/` but is an unsigned,
  not-seen-registered DOL form; per the build order, the governing standard
  for this package is the FMCSA ELDT curriculum (49 CFR 380 Appendix A), and
  the 160-hour total is the platform program total, not an ELDT federal hour
  minimum (ELDT sets curriculum and the 80% theory floor, not hours) — the
  course teaches that distinction explicitly in Module 1.
- State knowledge-test question counts (50/25/20) and 80% pass marks are the
  standard Indiana BMV/CDL-manual figures as taught in Module 11; they were
  not re-verified against a live BMV source during this build.
