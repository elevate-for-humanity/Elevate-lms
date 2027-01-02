-- 20261105215542_add_restricted_apprentice_licensing_evidence: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

create table if not exists public.apprentice_licensing_evidence (
 id uuid primary key default gen_random_uuid(),
 student_id uuid not null,
 enrollment_id uuid,
 occupation_code text not null,
 requirement_key text not null check (requirement_key in ('approved_standard','rapids_registration','signed_agreement','identity_eligibility','name_change','disclosure_documents','employer_mentor','ojt_verified','rti_verified','competencies_verified','rti_provider','wage_progression','transfer_credit','final_practical','official_completion','psi_eligibility','written_exam_pass','state_application','state_fee','license_issued','pla_route_confirmation')),
 status text not null default 'missing' check (status in ('missing','pending_review','verified','rejected','not_applicable')),
 evidence_reference text,
 verified_by uuid,
 verified_at timestamptz,
 reviewer_notes text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(student_id,occupation_code,requirement_key),
 constraint licensing_verified_requires_reviewer check (status <> 'verified' or (verified_by is not null and verified_at is not null and evidence_reference is not null))
);
alter table public.apprentice_licensing_evidence enable row level security;
revoke all on public.apprentice_licensing_evidence from anon, authenticated;
comment on table public.apprentice_licensing_evidence is 'Restricted evidence checklist. No automated eligibility approval; official documents require human verification.';
create index if not exists apprentice_licensing_evidence_enrollment_idx on public.apprentice_licensing_evidence(enrollment_id);
