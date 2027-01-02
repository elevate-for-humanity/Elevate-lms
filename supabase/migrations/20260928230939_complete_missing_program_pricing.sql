-- 20260928230939_complete_missing_program_pricing: record of the migration applied to production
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

update public.programs
set tuition=v.amount, total_cost=v.amount, price=v.amount, is_free=false,
    funding_eligible=v.funding_eligible, wioa_approved=v.wioa_approved,
    etpl_listed=case when v.slug='network-administration' then true else etpl_listed end,
    funding=case when v.slug='network-administration'
      then 'WIOA and workforce funding may be available for eligible participants after written agency authorization. Self-pay remains available.'
      else 'Self-pay program. Any workforce or employer funding must be separately verified in writing before it is described as approved.'
    end,
    funding_tags=case when v.slug='network-administration' then array['WIOA','WRG','Self-Pay']::text[] else array['Self-Pay']::text[] end,
    updated_at=now()
from (values
 ('cad-drafting',4000.00::numeric,false,false),
 ('graphic-design',4000.00::numeric,false,false),
 ('information-technology',1800.00::numeric,false,false),
 ('it-help-desk',2800.00::numeric,false,false),
 ('network-administration',4500.00::numeric,true,true),
 ('network-support-technician',2500.00::numeric,false,false),
 ('software-development',5000.00::numeric,false,false),
 ('peer-recovery-specialist',5000.00::numeric,false,false)
) as v(slug,amount,funding_eligible,wioa_approved)
where public.programs.slug=v.slug;
