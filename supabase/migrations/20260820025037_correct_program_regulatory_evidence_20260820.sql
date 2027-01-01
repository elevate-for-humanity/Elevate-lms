-- 20260820025037_correct_program_regulatory_evidence_20260820: record of the migration applied to production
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

-- Correct public regulatory evidence to exact, currently supportable program-level claims.

-- Business Administration is not treated as verified until the current DWD
-- listing can be mapped unambiguously to this exact canonical program record.
update public.program_regulatory_status prs
set status_value = 'not_verified',
    public_claim_allowed = false,
    source_reference = 'Current DWD public search returns Elevate Business Management; exact mapping to canonical Business Administration record not yet evidenced',
    source_url = 'https://indemandjobs.dwd.in.gov/Occupation/Training/11-9199/?target=_blank',
    verified_at = now(),
    updated_at = now()
from public.programs p
where prs.program_id = p.id
  and p.slug = 'business-administration'
  and prs.status_type in ('etpl','wioa');

update public.programs
set funding_eligible = false,
    funding_confirmed = false,
    wioa_approved = false,
    etpl_listed = false,
    updated_at = now()
where slug = 'business-administration';

-- Attach exact DWD evidence to CDL Workforce Ready Grant approval.
update public.program_regulatory_status prs
set status_value = 'verified',
    public_claim_allowed = true,
    source_reference = 'Indiana DWD INTraining: Commercial Driver''s License (CDL), Workforce Ready Grant Approved, Program Location ID 10005156, 2026-07-01',
    verified_at = now(),
    updated_at = now()
from public.programs p
where prs.program_id = p.id
  and p.slug = 'cdl-training'
  and prs.status_type = 'wrg';

-- Point HVAC evidence at current Indiana public training listings that name
-- Elevate for Humanity and HVAC Technician specifically.
update public.program_regulatory_status prs
set source_reference = case
      when prs.status_type = 'wrg' then 'Indiana NextLevel Jobs Available Job Training lists Elevate for Humanity under HVAC Technician'
      else 'Indiana DWD InDemandJobs training directory lists Elevate for Humanity Training Center - HVAC technician'
    end,
    source_url = case
      when prs.status_type = 'wrg' then 'https://www.in.gov/dwd/nextleveljobs/workforce-ready-grant/available-job-training/'
      else 'https://indemandjobs.dwd.in.gov/Occupation/Training/17-3029/?target=_blank'
    end,
    verified_at = now(),
    updated_at = now()
from public.programs p
where prs.program_id = p.id
  and p.slug = 'hvac-technician'
  and prs.status_type in ('etpl','wioa','wrg');

-- Retire any current evidence row that would continue the unsupported
-- Business Administration funding claim.
update public.program_claim_evidence pce
set is_current = false,
    updated_at = now()
from public.programs p
where pce.program_id = p.id
  and p.slug = 'business-administration'
  and pce.claim_key in ('etpl','wioa','wrg','funding');
