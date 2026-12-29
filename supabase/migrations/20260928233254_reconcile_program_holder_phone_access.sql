-- 20260928233254_reconcile_program_holder_phone_access: record of the migration applied to production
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

-- Reconcile dashboard phone access with current Program Holder lifecycle state.
-- Active/approved holders receive dashboard access to their assigned WebRTC
-- extension; the holder still chooses Ring/Vibrate/Silent in the PWA.
update public.communication_extensions ce
set enabled = true,
    updated_at = now()
from public.profiles p
join public.program_holders ph on ph.user_id = p.id
where ce.profile_id = p.id
  and lower(p.email) in (
    'operation@thecdlacademy.org',
    'info@enchantedheartstraining.com'
  )
  and ce.extension in ('106', '107')
  and ph.status in ('active', 'approved');

-- Inactive holders must not retain a callable dashboard extension.
update public.communication_extensions ce
set enabled = false,
    ring_mode = 'offline',
    presence_status = 'offline',
    updated_at = now()
from public.program_holders ph
where ph.user_id = ce.profile_id
  and ph.status = 'inactive';
