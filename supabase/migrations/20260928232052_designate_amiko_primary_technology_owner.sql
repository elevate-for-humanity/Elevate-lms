-- 20260928232052_designate_amiko_primary_technology_owner: record of the migration applied to production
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

-- Ameco's Enterprise / Amiko Martin is the accountable owner for every
-- technology program in her approved scope.
update public.program_holder_programs php
set role_in_program = 'owner',
    is_primary = true
from public.programs p
where php.program_id = p.id
  and php.program_holder_id = (select id from public.program_holders where organization_name = 'Ameco''s Enterprise' order by created_at asc limit 1)
  and p.slug = any(array[
    'information-technology',
    'cad-drafting',
    'graphic-design',
    'software-development',
    'web-development',
    'network-support-technician',
    'network-administration',
    'cybersecurity-analyst',
    'it-help-desk',
    'data-analytics'
  ]);
