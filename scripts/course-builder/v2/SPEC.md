# V2 Course Build-Out Spec (Dec 24, 2026 — Elizabeth's order)

Build a NEW, complete version of an existing course + workbook. The new version is for
students moving forward ONLY. Current students keep the version they are in.

## Forward-only rule (hard)

- NEVER update, delete, or renumber rows/content of the existing (old) course or workbook.
- The new version is a NEW course row with a NEW dated slug (given in your task), new module
  rows, new lesson rows, a new digital_workbooks row and new section rows.
- Your apply script must, before inserting anything: snapshot the OLD course as a published
  v1 in `course_versions` + `course_version_modules` + `course_version_lessons` IF the old
  course has no published version yet (freeze what current students see), then insert the
  new course and snapshot it as its own v1. Existing enrollments keep pointing at the old
  course_id — that is the pin. Do not touch `program_enrollments`.

## Package layout (all inside the repo)

```
scripts/course-builder/v2/<key>/
  course.json        — metadata + module map
  lessons/<slug>.json — one file per lesson
  workbook.json      — the new digital workbook
  PACKAGE-NOTES.md   — build evidence (see below)
scripts/apply-<key>-v2.ts — apply script (dry-run default)
```

### course.json

```json
{
  "key": "barber",
  "newSlug": "barber-apprenticeship-v2-20261224",
  "title": "...",
  "programSlug": "barber-apprenticeship",
  "oldCourseSlugs": ["barber-apprenticeship", "barber-apprenticeship-complete-20261013"],
  "requiredHours": 260,
  "hoursBasis": "Registered Appendix A RTI outline, RAPIDS 0030CB",
  "modules": [
    { "slug": "...", "title": "...", "subjectHours": 60, "lessonSlugs": ["...", "..."] }
  ]
}
```

Module subjectHours must sum EXACTLY to requiredHours. Lesson durations (minutes) inside a
module must sum EXACTLY to subjectHours × 60.

### lessons/<slug>.json

```json
{
  "slug": "barber-anatomy-01-circulatory-system",
  "moduleSlug": "...",
  "title": "...",
  "type": "lesson | simulation | checkpoint | exam",
  "durationMinutes": 120,
  "hourCategory": "RTI subject name from the outline",
  "objectives": ["≥3 measurable objectives"],
  "keyTerms": [{ "term": "...", "definition": "..." }],
  "contentHtml": "<p>Full instruction…</p>",
  "quiz": {
    "passingScore": 80,
    "questions": [
      { "prompt": "...", "choices": ["4 options"], "answerIndex": 0,
        "rationale": "...", "type": "recall | scenario | calculation" }
    ]
  },
  "simulation": { "simulator": "scenario-sim", "simId": "..." }
}
```

Content standard (Elizabeth's course-build standard — premium, industry-aligned, no shells):

- Every `lesson` has ≥2,500 characters of real instructional content in her existing voice:
  safety-honest, scope-clear ("a quiz does not establish practical competence" style honesty
  where relevant), written as instruction, not outline. Procedures are written as numbered
  step sequences. Technique is taught WITH numbers: formulas, ratios, volumes, timing,
  temperatures, grit/speed values — never only "when to stop."
- Every lesson has ≥5 key terms and ≥5 quiz questions (scenario/calculation types included,
  not recall only). Checkpoints (one per module) have ≥10 questions drawn from that module.
  The final exam has ≥40 questions sampled across ALL modules, roughly proportional to
  module hours, and must NOT reuse quiz questions verbatim.
- No placeholder text, no lorem, no "content coming soon", no duplicated lessons.
- Simulation lessons: type `simulation`, carry a `simulation` object, still include full
  contentHtml teaching the underlying procedure, objectives, key terms, and a ≥5-question
  quiz. Each program ships exactly the simulation lessons named in its task.

### workbook.json

```json
{
  "title": "...",
  "slug": "<program>-workbook-v2",
  "sections": [
    {
      "sectionNumber": 1,
      "title": "...",
      "unit": "Module title",
      "pdfPage": 1,
      "lessonSlug": "...",
      "teaching": "≥600 characters of section teaching text in the same voice",
      "prompts": {
        "explain": "one prompt, unique to this section's topic",
        "checklist": ["≥4 concrete checklist items"],
        "practice": "one hands-on practice task, unique to this section",
        "scenario": "one client scenario question, unique to this section"
      }
    }
  ]
}
```

- One workbook section per course lesson (same order). pdfPage runs sequentially.
- EVERY prompt must be unique across the workbook and specific to its section's topic.
  Generic template prompts ("Explain the key concepts from this section…") are a defect —
  the review counted them; do not reproduce them.

### Apply script (scripts/apply-<key>-v2.ts)

Model on `scripts/apply-barber-content.ts` (Supabase service-role writes) and
`scripts/apply-scenario-simulation.ts` (dry-run default, --apply to write). It must:

1. Load the package from `scripts/course-builder/v2/<key>/`.
2. Resolve the OLD course by `oldCourseSlugs[0]`; if it has no published row in
   `course_versions`, insert a published v1 + module/lesson links (freeze current version).
3. Insert the NEW course row: slug = newSlug, title, program_id copied from the old course,
   status 'published', is_active true.
4. Insert modules (`course_modules`: course_id, slug, title, order_index) and lessons
   (`course_lessons`: course_id, module_id, slug, title, content, lesson_type, order_index,
   duration_minutes, passing_score, quiz_questions mapped to
   `{question, options, correct}`, key_terms, learning_objectives, hour_category,
   content_json = `{ experience: { simulation } }` when the lesson has one,
   is_published true, status 'published').
5. Insert the workbook (`digital_workbooks`: slug, title, program_id from old course) and
   sections (`digital_workbook_sections`: workbook_id, section_number, title, unit,
   pdf_page, lesson_id of the matching NEW lesson, prompts JSON).
6. Snapshot the NEW course as its published v1 (course_versions + links).
7. Print a summary: lessons inserted, total minutes, workbook sections.
   NEVER update or delete old-course rows. Bare run = dry-run plan only.

### PACKAGE-NOTES.md (evidence)

- Duration arithmetic: per-module lesson minutes → subject hours → required total.
- Lesson → standard mapping: which Appendix A subject / competency each module serves.
- Dedupe evidence: counts of unique workbook prompts; statement that no lesson content is
  duplicated and the final exam samples every module (list questions per module).
- Simulation lessons list with simIds.
- Anything you could NOT verify or had to assume, named plainly.

## Shared files you must NOT edit

`lib/compliance/appendix-a-standards.ts`, `lib/simulations/registry.ts`,
`lib/lms/simulations/index.ts`, `components/lms/InteractiveLessonExperience.tsx`,
`apps/lms/app/api/learner/interactions/route.ts`. If your program needs a change there,
write it in PACKAGE-NOTES.md under "Shared-file changes needed" — the integrator applies it.

## Program page fixes you SHOULD make

Your program's file in `data/programs/` may overstate the standard (competency counts,
hours, credentials). Correct it to the signed standard per your task instructions. That file
is yours alone — no other builder touches it.

## Sources

- The review of your program: `~/workspace/beauty-workbooks-review-20261224/` (REVIEW.md +
  your per-program detail file + extracted current texts). The defect list is your work order.
- Signed Appendix A copies: `~/workspace/your_files/appendix-a-copies-20261224/` (INDEX.md
  first). The signed standard governs over any repo file that disagrees with it.
- Repo standards data: `lib/compliance/appendix-a-standards.ts` (read for the RTI outline;
  if it disagrees with the signed copy, follow the signed copy and flag it in your notes).
- Existing good lesson text may be carried forward and expanded — never pasted twice.
