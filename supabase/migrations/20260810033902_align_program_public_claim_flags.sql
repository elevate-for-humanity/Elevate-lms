-- 20260810033902_align_program_public_claim_flags: record of the migration applied to production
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

UPDATE public.programs
SET dol_registered = (slug = 'barber-apprenticeship')
WHERE dol_registered IS DISTINCT FROM (slug = 'barber-apprenticeship');

UPDATE public.programs
SET wioa_approved = (slug IN ('cdl-training','hvac-technician','business-administration','financial-literacy'))
WHERE wioa_approved IS DISTINCT FROM (slug IN ('cdl-training','hvac-technician','business-administration','financial-literacy'));

UPDATE public.programs
SET etpl_listed = (slug IN ('cdl-training','hvac-technician','business-administration','financial-literacy'))
WHERE etpl_listed IS DISTINCT FROM (slug IN ('cdl-training','hvac-technician','business-administration','financial-literacy'));
