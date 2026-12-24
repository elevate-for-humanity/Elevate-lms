# Drug Test Collection — v2 package notes (2026-12-24)

Package: `scripts/course-builder/v2/drug-test-collection/` · Apply: `scripts/apply-drug-test-collection-v2.ts` · Status: **APPLIED to production and read back clean** (see `~/workspace/intraining-syllabi-20261224/drug-test-collection-course-report.md`).

## Case found
No course existed for drug test collection in any form (no shell, no lessons, no enrollments) — nothing to freeze. The `programs` row was also missing: migration `20261224210000` is in the ledger but the runner applied the builder lane's `website_generation_jobs` migration under the same version prefix, so the program insert never ran. (The migration file has since been renamed to `20261224220000_...` in the working tree by the landing lane, which resolves the collision for future replays; its `ON CONFLICT DO NOTHING` makes it harmless against the row this apply created.)

## What was built
- Course `drug-test-collection-v2-20261224` — "Drug Test Collection — DOT Specimen Collector (49 CFR Part 40)", 11 modules, 35 lessons (23 content incl. 1 simulation + 11 checkpoints + 44-question final exam), 1,920 minutes = the syllabus's 32 hours exactly, per-module minutes equal to syllabus hours.
- Workbook `drug-test-collection-workbook-v2` — 35 sections (one per lesson), 105 stored prompt strings, all unique (verified in production).
- Simulation `drug-test-collection-lab` — config at `lib/lms/simulations/drug-test-collection-scenario-simulation.ts` (9 steps, 110 points, 17 responses), stored in lesson `dtc-17-mock-collection-lab`'s `content_json.experience.simulation`. Scorer-tested with the real engine (`scoreScenarioAttempt`): perfect = 100/completed; hard-fail choices (collect without ID, discard an out-of-range specimen, combine shy-bladder voids, forged custody signature) = 0; truncated attempts rejected.
- Program row `drug-test-collection` inserted with migration values, plus the catalog pieces `enforce_program_publication_readiness` requires: hero media, Apply/Eligibility CTAs, one available SELF_PAY track ($4,500 — no funding claim is made for this program), and the 11-module published outline. Program flipped to published after the course published; both guards passed.
- Content correctness note: handwashing follows 49 CFR 40.63(b) (wash and dry BEFORE providing; no washing again until after handover), verified against the eCFR during the build. Shy bladder follows §40.193 / 40.65(a) (in-range partial discarded in front of the donor, never combined; 3 hours; 40 oz cap).

## Shared-file changes needed (integrator step — NOT done by this build)
The learner interactions API scores from the lesson's stored config, so the lab already works at runtime. To complete catalog registration of the new sim:
1. `lib/lms/simulations/index.ts` — add `drug-test-collection-lab` → `DRUG_TEST_COLLECTION_SIMULATION` to `SCENARIO_SIMULATIONS`.
2. `lib/simulations/registry.ts` — register the sim for the standalone simulations surface.
3. `scripts/course-builder/v2/verify-v2-package.mjs` — **already done by this build**: `'drug-test-collection-lab'` added to `KNOWN_SIMS` (additive one-liner); the package verifier passes all checks.

## Forward-only compliance
No existing course, lesson, workbook, program, or student record was updated, deleted, or renumbered. The only pre-existing-object write was the insert-if-missing of the `drug-test-collection` program row (absent in production) and its new catalog child rows. Legacy programs `drug-alcohol-specimen-collector` and `phlebotomy` were not touched.
