# Program interactive-learning upgrade

Owner request: every program must include relevant 3D practice, simulations,
interactive instruction, assignments, feedback and saved work. This document
records implementation and acceptance separately; it is not a certification
that the entire catalog is complete.

## Source findings

Baseline main: `98f41b129d46bb2d90ae9ec5e1487bdb46128a6c`.

- The shared lesson player already supports authored scenarios and server-side
  scoring. Its 3D workspace selector previously supported only the business and
  bookkeeping scenario IDs; nine other authored scenarios received no workspace.
- Beauty workbooks attached a single introductory activity only to section 1.
  Barber workbooks repeated three guard/fade questions across eight sections,
  including tool-maintenance and scissor topics. The standalone 3D mannequin
  was not connected to the selected task.
- Business retail already contains 20 interactive project labs with 3D workspaces
  and saved attempts. Preserve these instead of building competing activities.
- The course completeness report checked basic lesson/assignment presence but
  did not inventory interactive-content or simulation coverage.

## Corrections

1. Add explicit, topic-matched beauty/barber activities with shared 3D area
   selection, accessible equivalent controls, decision feedback, assignment
   prompts and review criteria. Unsupported sections receive no generic repeat.
2. Add six bookkeeping transfer/calculation cases alongside existing payroll,
   business projects and month-end simulations. Block movements change the
   numerical model, with equivalent controls when WebGL is unavailable.
3. Expand known authored scenarios to domain-specific workspaces. This only
   changes rendering of attached simulations, not their publication or scoring.
4. Send new formative attempt summaries through the existing authenticated,
   optimistic-versioned workbook writer. Append without truncating existing
   answers; deduplicate retries; retain failed saves; respect read-only preview.
5. Extend the existing admin completeness page/API with per-course authored
   interactions, exercises, simulation specifications, source-wired 3D scenario
   counts, practical rubrics, meaningful assignments and named lesson gaps.
   Drafts, empty shells and `threeD` markers are not acceptance evidence.
   A separate paginated program inventory includes active programs with zero
   course links, distinguishes external delivery, and flags conflicting delivery
   metadata without assuming that a partner's class is missing.
6. Apply simulation and interactive 3D checklist items to every future builder
   publication, including non-trade programs. Only registered simulations count;
   3D checks require known source wiring. Existing owner acknowledgement behavior
   remains explicit, and no current learner access is changed.
7. Correct the shared JSX error boundary to honor supplied fallback content.
   Extensionless imports can resolve that file instead of the TypeScript file;
   both paths must preserve accessible task controls after a scene fails.

## Portfolio acceptance checklist

For each active program/course, record exact course and lesson IDs before
claiming readiness:

- Curriculum: program objectives and every required domain covered by authored
  instruction; any partner-delivered portions explicitly identified.
- Practice: program-relevant 3D actions connected to decisions or calculations,
  not a decorative object; relevant simulations and retry feedback.
- Assignments: clear deliverable and rubric, student submission, instructor
  feedback and grading where required; virtual self-check is not instructor approval.
- Persistence: sign in as an authorized test learner, submit, leave, reopen,
  compare saved work; verify errors, version conflicts and ownership isolation.
- Access: keyboard alternatives, narrow mobile layout, reduced motion where
  relevant, and meaningful behavior when WebGL or network access fails.
- Release: protected CI, correct Google revision/image/SHA, authenticated
  browser/GPU acceptance on the actual released revision.

## Remaining boundaries

The catalog has multiple records for some programs and records with no
`course_lessons`; do not merge records, replace student progress, or assume a
partner's delivery is absent merely from a zero count. The admin report exposes
these distinctions for verification. Previously unpublished content remains
unpublished. No practical hours, grades, credentials, student responses,
payments or enrollment statuses are changed by this upgrade.

The read-only program inventory also found 79 active, non-archived program
records: 61 marked internal LMS, 16 external/partner delivery and two with no
delivery model. Of those marked internal, 45 had no active course link in the
queried canonical table. This is a linkage/delivery finding, not proof that no
legacy, partner or separately hosted curriculum exists.

Follow-up relationship verification found that Business Start-Up legitimately
shares an active canonical course through `program_courses`. The inventory now
counts the union of direct ownership and bridge links, deduplicated per program,
so the initial 45 direct-owner gaps become 44 gaps across both relationships.
Inactive/archived courses and unknown legacy IDs do not inflate these counts.
The remaining direct-owner group includes 20 programs with active older training
records; those records must be inspected rather than replaced with duplicates.

Existing HVAC renderer/access work is in PR #3443. Do not duplicate that repair
or treat its source tests as live student acceptance.

Hosted full-suite validation on initial head `97e1c9a` found two failures among
13,184 tests: a beauty split-preview regression and the existing HVAC delayed
task-reset race. The beauty and new bookkeeping models must use the shared
LearningPreview target so controls stay in the instruction panel while the
interactive model stays in the preview panel. The existing workspace contract
test must use a supported authored chapter and preserve panel/state assertions.
Reuse the exact atomic task reset from PR #3443 head
`3b2f0ac35c224f7319996150a6975c20a7bde403`; the resulting
`Hvac3dTaskPlayer.tsx` blob is `f9d608cc9d3c55510003f68427a421518515b0f6`.
This keeps the established repair provenance rather than inventing a competing
HVAC implementation. All old-head passing tests remain old-head evidence until
the corrected head passes its own checks.

The existing isolated Chromium harness now includes 46 required browser cases:
the original five labs plus nine scenario domains, four beauty model variants
and the accounting transfer model on desktop/phone, with eight unavailable-GPU
paths. It checks real canvas rendering and raycast input, equivalent controls,
state retention and network isolation. Its Vite fixture compiles locally.
Local Chromium is unavailable and the standard installation was blocked by CDN
403/Gateway 400 responses, so no local GPU execution is claimed. The existing
hosted Chromium job must provide that evidence. This last extension changes
test fixtures and the harness only, not production application code.

## Validation record

Record final test counts, check results, PR and runtime evidence in the final
pull request. Injected-scene tests prove shared callbacks, task transport and
fallback behavior; they do not prove that a physical browser GPU rendered a
scene. The report must continue to display runtime verification as required
until authenticated live acceptance exists.

### Workbook schema relationship correction

The exact-head repository integrity check detected an invalid `digital_workbook_sections.course_id` query in the new report. Sections belong to lessons through `lesson_id`; the loader now follows the loaded canonical lesson IDs in bounded batches and attributes sections to their lesson's course. A real-schema fixture covers a section linked to a lesson beyond page one and excludes unrelated/unlinked sections. The three affected suites pass (28 tests); the repository schema-drift audit exits successfully with no new signatures. No database migration or learner data change is required.


### Explicit beauty WebGL fallback

Hosted Chromium showed that a missing WebGL context can fail outside React's render error path before the beauty activity displays its learner fallback. The beauty station now checks WebGL support before mounting Three/Fiber. When unavailable it renders the existing status and leaves the labeled keyboard/touch controls usable; it does not create a canvas, grade work, award hours or change learner records. The existing real-browser fallback cases remain the acceptance proof.


### HTML parser security advisory

The exact-head security gate began reporting GHSA-wp8c-jm64-5g84 after the registry advisory changed. The workspace now resolves every transitive parse5 consumer, including jsdom and cheerio, to patched parse5 8.1.1. The frozen lockfile retains prior package records for reproducibility but every dependency snapshot points to the patched version. Acceptance requires the frozen install, full functional suite and dependency audit; the audit is not suppressed.
