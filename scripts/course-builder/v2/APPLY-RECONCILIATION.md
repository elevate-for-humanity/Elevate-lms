# V2 Apply-Script Reconciliation (integrator pass, Dec 24, 2026)

The 14 `scripts/apply-*-v2.ts` scripts were written independently against
SPEC.md. Before landing, the integrator reconciled them against the
production schema facts established during the build-out. Uniform patches
applied to every script (except `apply-cdl-v2.ts` and `apply-hvac-v2.ts`,
which already implemented them):

1. **`course_lessons.lesson_type`** — production values in use are
   `exam / checkpoint / lab / assignment / quiz / lesson`; there is no
   `simulation` value. Simulation lessons are now stored as `lab` with the
   full resolved simulation config in `content_json.experience.simulation`
   (the pattern the CDL and HVAC scripts already used).
2. **`course_lessons.hour_category`** — production values in use are
   `exam / self_study / didactic / practical`. Packages carry the RTI
   subject name in `hourCategory`; that name is preserved in the package
   files and in each course's module titles. At insert, the column now
   receives `exam` (exam/checkpoint lessons), `practical` (simulation
   lessons), or `didactic` (all other lessons).
3. **`digital_workbook_sections.prompts`** — a production CHECK constraint
   (migration 20261028003222) requires a JSON array of exactly 3 strings.
   All scripts now store `[explain, practice, scenario]`. The full prompt
   object (including `checklist`) and the section `teaching` text remain
   in each package's `workbook.json`, which is the repo source of truth;
   the barber/ai-engineering/welding scripts additionally copy the full
   object onto the lesson's `resources` as a `workbook_instruction`
   entry at apply time.
4. **Simulation resolution** — the barber, cosmetology, esthetician, and
   nail scripts originally stored the raw `{ simulator, simId }`
   reference. They now resolve the full config through
   `scripts/course-builder/v2/sim-registry.ts` `resolveSimulation()`,
   like the other ten scripts.

All 14 scripts parse cleanly after the patch (esbuild transpile check,
Dec 24, 2026). They remain **dry-run by default**; none was run against
production in this build-out.

## Named pre-apply checks (confirm against the live schema on first dry-run)

- `digital_workbooks.cover_image` / `source_library_id` are NOT NULL.
  Barber/AI/welding insert `''` + a library slug; EMT inherits both from
  the program's existing workbook row; HVAC fails loudly if no matching
  `content_library` row exists. The bookkeeping, CNA, culinary,
  esthetician, nail, tax-preparation, and youth-culinary scripts do not
  set them — confirm the live columns' defaults, or adopt the EMT
  inherit-from-prior pattern, before `--apply`.
- `course_versions` insert shapes follow SPEC.md; any additional required
  live-schema columns will surface on the first dry-run.
- The clone used for the build-out had no `node_modules`; the scripts
  were parse-checked (esbuild) but not typechecked or dry-run against a
  database. First production step for each package: `pnpm install`,
  dry-run, read the plan, then `--apply`.
