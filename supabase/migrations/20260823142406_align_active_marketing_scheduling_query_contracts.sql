-- 20260823142406_align_active_marketing_scheduling_query_contracts: record of the migration applied to production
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

alter table public.faqs
  add column if not exists "order" integer generated always as (display_order) stored;

alter table public.license_tiers
  add column if not exists is_active boolean not null default true;

update public.license_tiers
set is_active = false
where lower(coalesce(status, '')) in ('inactive', 'disabled', 'archived');

alter table public.staff
  add column if not exists accepts_appointments boolean not null default false;

alter table public.appointment_types
  add column if not exists is_active boolean not null default true;

comment on column public.faqs."order" is
  'Read-only compatibility alias for canonical display_order; remove after all callers use display_order.';
comment on column public.license_tiers.is_active is
  'Runtime visibility flag retained alongside legacy textual status.';
comment on column public.staff.accepts_appointments is
  'Explicit scheduling opt-in; false by default.';
comment on column public.appointment_types.is_active is
  'Runtime appointment-type visibility flag.';
