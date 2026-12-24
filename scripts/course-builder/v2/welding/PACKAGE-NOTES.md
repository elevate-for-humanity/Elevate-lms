# Welding v2 Package — Build Notes (2026-12-24)

Course: **Welding Foundations** — new slug `welding-v2-20261224`, old course
`welding-foundations` (untouched). Program slug `welding`
(Welding Certification, per `lib/program-registry.ts`).
requiredHours = **576**, hoursBasis = "Program total 576h (platform programs table)".

Verification: `node scripts/course-builder/v2/verify-v2-package.mjs welding`
→ **ALL CHECKS PASSED** (60 lessons, 34,560 minutes = 576 hours, 2 simulation
lessons, 60 workbook sections, 60 unique explain prompts).

## Duration arithmetic (lesson minutes → subject hours → required total)

| # | Module | Lessons | Minutes | Hours |
|---|--------|---------|---------|-------|
| 1 | Welding Safety & PPE (OSHA, Fumes, Electrical) | 300+240+300+300+240(sim)+780(lab)+240(cp) | 2,400 | 40 |
| 2 | Blueprint Reading, Weld Symbols & Metallurgy Basics | 360+480+360+480+360+1,080(lab)+240(cp) | 3,360 | 56 |
| 3 | SMAW (Stick) Theory & Lab | 360+360+360+480+1,560(lab)+480+2,400(lab)+240(sim)+360(cp) | 6,600 | 110 |
| 4 | GMAW (MIG) Theory & Lab | 360+480+360+1,800(lab)+360+2,280(lab)+360(cp) | 6,000 | 100 |
| 5 | FCAW Theory & Lab | 300+300+300+2,340(lab)+360(cp) | 3,600 | 60 |
| 6 | GTAW (TIG) Theory & Lab | 360+360+480+1,800(lab)+480+1,560(lab)+360(cp) | 5,400 | 90 |
| 7 | Oxy-Fuel & Plasma Cutting | 300+300+300+1,260(lab)+240(cp) | 2,400 | 40 |
| 8 | Weld Inspection, Defects & Repair | 300+480+300+1,080(lab)+240(cp) | 2,400 | 40 |
| 9 | Fabrication, Fit-Up & Shop Math | 300+300+600(lab)+240(cp) | 1,440 | 24 |
| 10 | AWS Certification Preparation (D1.1 Awareness + Test Coupons) | 240+240(lab)+240(cp)+240(exam) | 960 | 16 |
| | **Total** | **60 lessons** | **34,560** | **576** |

34,560 minutes = 576 × 60 exactly. Every module's lesson minutes sum exactly
to its subjectHours × 60 (asserted by the generator and by the repo verifier).

Structure per SPEC.md: one checkpoint per module (10 checkpoints, ≥10 questions
each), supervised in-person lab lessons carry the bulk of process-module hours
and are labeled as in-person supervised lab with instructor sign-off — no lab
claims online completion of welds. The final exam sits in Module 10.

## Lesson → standard mapping

This is a platform program-total build (576h from the platform programs table),
not a registered Appendix A RTI outline; modules map to the subject outline in
the build task, which follows AWS D1.1 / AWS A2.4 / OSHA 29 CFR 1910 Subpart Q
and 1910.133 subject matter:

- M1 → OSHA 1910 Subpart Q hot work, 1910.133 eye protection, 1910.252/1910.134
  ventilation & respiratory, 1910.253 cylinder storage, 1910.146 confined space.
- M2 → AWS A2.4 weld symbols; print reading; steel metallurgy (HAZ, carbon
  equivalent, hydrogen cracking) as the science base for D1.1 practice.
- M3–M6 → Process competency per AWS D1.1 process families (SMAW, GMAW, FCAW,
  GTAW): parameters with worked numbers (e.g., E7018 1/8 in. = 90–150A;
  GMAW short-circuit 18–19V / 190–230 ipm / C25 at 25 CFH; FCAW E71T-1
  26V / 300 ipm; GTAW 1A per 0.001 in.), positions 1G–4G with 5G/6G awareness.
- M7 → Oxy-fuel (tip/pressure charts, 15 psi acetylene limit) and plasma cutting.
- M8 → AWS D1.1 visual acceptance thinking, guided bend criteria (1/8-in.
  single-discontinuity rule), NDT awareness (PT/MT/UT/RT), repair loop.
- M9 → Fabrication mathematics (bolt-circle chords, shrinkage ≈1/16 in. per
  butt joint), fit-up tolerances, tack/jig strategy.
- M10 → AWS D1.1 qualification system awareness (WPS/PQR/prequalification,
  welder performance qualification, 6-month continuity) + test-condition
  coupons. The module states plainly that course completion is preparation,
  not AWS certification.

## Simulation lessons (exactly 2, per task)

1. `welding-safety-05-osha-hazard-inspection-sim` —
   `{ "simulator": "scenario-sim", "simId": "osha-hazard-inspection-lab" }` (Module 1)
2. `welding-smaw-08-weld-booth-sim` —
   `{ "simulator": "scenario-sim", "simId": "welding-weld-booth-lab" }` (Module 3)

Both simIds are in the verifier's KNOWN_SIMS set and in
`lib/lms/simulations/index.ts`. The apply script resolves the full simulation
config via `resolveSimulation` from `scripts/course-builder/v2/sim-registry.ts`.

## Final exam sampling (40 questions, none reused verbatim from lesson quizzes)

Per module: Safety 3 · Blueprint/Metallurgy 4 · SMAW 8 · GMAW 7 · FCAW 4 ·
GTAW 6 · Cutting 3 · Inspection 3 · Fabrication 1 · AWS 1 = **40**,
roughly proportional to module hours.

## Dedupe evidence

- Workbook: 60 sections (one per lesson, same order, pdfPage 1–60 sequential).
  Unique prompts: **60 explain + 60 practice + 60 scenario = 180 unique
  prompts**, each specific to its section (coupon logs, symbol drills, setting
  calculations, defect diagnoses). Checklists: 60 × ≥4 items.
- No two lessons share identical contentHtml (verifier hash check passed).
- No quiz question repeats verbatim within any lesson (verifier check passed);
  final-exam questions were authored fresh for the exam.

## Content standard

Every lesson/simulation carries ≥2,500 characters of instructional content
(verifier-enforced), ≥5 key terms, ≥3 objectives, ≥5 quiz questions including
scenario/calculation types; checkpoints ≥10 questions; exam = 40. Technique is
taught with numbers throughout: amperage ranges by electrode/diameter,
voltage/WFS pairs, gas types and CFH flow rates, joint preparations, positions,
defect causes with corrective settings, cutting tip sizes and pressures.

## Assumptions / could NOT verify

- **No welding file exists in `data/programs/`** (checked 2026-12-24: the
  directory has no welding program file), so there was no program page to
  correct under SPEC.md's "Program page fixes" and no official theory/lab
  split to read. The task's subject outline was used as given; programSlug
  `welding` was taken from `lib/program-registry.ts` (Welding Certification).
- Old-course state (published, 14 lessons, ~23 stated hours, 1 sim lesson) is
  as stated in the build task; the database was not queried for this build.
  The apply script resolves the old course by slug at run time and freezes it
  as published v1 if it has none.
- The apply script was **not run** (per instructions) and could not be
  typechecked here because this worktree has no `node_modules` installed. It
  is a close adaptation of `scripts/apply-barber-v2.ts` with the
  `resolveSimulation` handling from `scripts/apply-ai-engineering-v2.ts`;
  only welding-specific strings (package dir, slugs, labels,
  `source_library_id: 'welding-v2-20261224'`) differ.
- Prices/funding were not touched anywhere.

## Shared-file changes needed

None. Both required simIds already exist in the shared simulation registry.
