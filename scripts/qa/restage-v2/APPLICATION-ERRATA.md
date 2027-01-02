# Application errata — QA restage v2 + convergence v3 (applied December 28, 2026)

This package was applied to the isolated QA project (elevate-lms-qa,
isdgjcdabhxxozarmxta) on December 28, 2026, by chunked fill in the
Supabase SQL editor, and verified by readbacks Q1–Q6 run twice with
identical results. The record below is part of the package: a future
replay must follow it, not the raw package text alone.

## What was actually applied

- qa-converge-v3.sql — all four sections, clean. Every gated operation
  passed its apply-time check; no column dropped, no row touched.
- qa-restage-v2.sql — chunks 1–7, 8B, 9, 10, 11B, then the part-8
  VALIDATE statement (success). Chunk 12 is comments only.
- fix-01.sql (this directory) — additive close-out, applied after the
  readbacks: course_lessons.activity_type + scenario_prompt (production
  dump ordinals 16–17), and the digital_workbook_responses_version_check
  constraint under its production name.

## Deviations from the package text (read before replaying)

1. **Chunk 8 was applied as 8B** — the original chunk 8 minus exactly
   one DO block: `lesson_progress_partner_read`. That policy's text, as
   transcribed in the production-definition migration
   20261228170000 and copied into this package, is syntactically
   unbalanced (42601, one closing parenthesis short) and cannot execute
   anywhere. It was NOT hand-corrected. Correction path: re-read the
   live production pg_policies text and fix the transcription in both
   the migration and this package. The policy is a partner
   apprentice-placement read; the Bookkeeping walk does not exercise it.
2. **Chunk 11 was applied as 11B** — identical except the self-check
   CHECK's two Unicode-escape lines, restored byte-for-byte from the
   repo migration 20261210040500 (the package carried
   `U&'[^\+\010000-\+\10FFFF]'`, an invalid escape; the source reads
   `U&'[^\+010000-\+10FFFF]'`). Fix the same line in qa-restage-v2.sql
   and part7-selfcheck-fk.sql before any replay.
3. The SQL editor runs each filled chunk as ONE transaction: a failure
   rolls back the whole chunk (proven by chunk 8's first attempt —
   readback showed none of its statements had landed).

## Verified end state (Q1–Q6, twice, identical)

- 117 columns across the five tables (course_lessons 72,
  lesson_progress 21, digital_workbooks 9, digital_workbook_sections 8,
  digital_workbook_responses 7). The earlier "119" expectation rested on
  two columns (responses.workbook_id, responses.created_at) that appear
  in no production source; the founding migration defines six response
  columns and QA holds those six plus its id primary key.
- All seven staged functions present with exact production identity
  arguments; RLS enabled on all five tables, FORCED only on
  lesson_progress; answers CHECK in its M6 form and validated.
- QA holds MORE staged dependencies than the package assumed, so these
  guard-landed and are expected on replay: course_lessons policies
  org_read, organization_authors, progressive_lesson_enrolled_read;
  FKs media_asset_id_fkey, required_skill_id_fkey; lesson_progress
  admin_delete/insert/update, lp_admin_select, lp_owner_insert,
  lp_owner_update, lp_super_admin_select; triggers
  trg_course_lessons_updated_at, trg_auto_tenant_lesson_progress.
- Named still-absent: lesson_progress_partner_read (defect, above),
  lesson_progress_admin_read and the paced policy pair (functions
  unstaged), course_lessons instructor_read,
  holder_lesson_enrollment_required, paced_lesson_select, and the FKs
  previous_version_fk, rubric_id_fkey, video_job_id_fkey (targets
  unstaged).
- digital_workbooks_program_id_fkey reads ON DELETE CASCADE in QA
  (three independent readings). Production's current action for this FK
  was outside the December 28 production dump's scope and is unverified;
  the founding migration's form is a plain REFERENCES.
- Two early diagnostic readbacks (R2, R6) contained errors that
  propagated into the convergence package's expectations (phantom
  columns present, one real column missed). The Q1–Q6 double readback
  supersedes them.
