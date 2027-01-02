-- 20260928234239_synchronize_coordinator_visible_program_pricing: record of the migration applied to production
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

-- Synchronize coordinator-visible catalog prices from the canonical program
-- definitions so oversight dashboards never hide known published amounts.
update public.programs
set tuition = case slug
      when 'construction-trades-certification' then 3800
      when 'emergency-health-safety' then 4950
      when 'forklift' then 500
      when 'hospitality' then 1800
      when 'office-administration' then 1800
      when 'project-management' then 2000
      else tuition
    end,
    total_cost = case slug
      when 'construction-trades-certification' then 3800
      when 'emergency-health-safety' then 4950
      when 'forklift' then 500
      when 'hospitality' then 1800
      when 'office-administration' then 1800
      when 'project-management' then 2000
      else total_cost
    end,
    price = case slug
      when 'construction-trades-certification' then 3800
      when 'emergency-health-safety' then 4950
      when 'forklift' then 500
      when 'hospitality' then 1800
      when 'office-administration' then 1800
      when 'project-management' then 2000
      else price
    end,
    is_free = false,
    funding_tags = case slug
      when 'construction-trades-certification' then array['WIOA','WRG','Self-Pay']::text[]
      when 'emergency-health-safety' then array['WIOA','Self-Pay']::text[]
      when 'forklift' then array['Self-Pay']::text[]
      when 'hospitality' then array['WIOA','WRG','Self-Pay']::text[]
      when 'office-administration' then array['WIOA','WRG','Self-Pay']::text[]
      when 'project-management' then array['WIOA','Self-Pay']::text[]
      else funding_tags
    end,
    funding = case slug
      when 'forklift' then 'Self-pay program. Any sponsor or workforce funding must be verified in writing before it is described as approved.'
      else 'Workforce funding may be available only after program eligibility, participant eligibility, and written agency authorization are verified. Self-pay remains available.'
    end,
    updated_at = now()
where slug in (
  'construction-trades-certification',
  'emergency-health-safety',
  'forklift',
  'hospitality',
  'office-administration',
  'project-management'
);
