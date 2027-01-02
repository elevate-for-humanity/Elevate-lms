-- 20260810055022_add_atomic_platform_event_claiming: record of the migration applied to production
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

alter table public.platform_events
  add column if not exists locked_at timestamptz;

create or replace function public.claim_platform_events_v1(p_limit integer default 20)
returns setof public.platform_events
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  with candidates as (
    select pe.id
    from public.platform_events pe
    where (
      (pe.processing_status in ('pending','failed') and pe.available_at <= now())
      or (pe.processing_status = 'processing' and pe.locked_at < now() - interval '10 minutes')
    )
      and pe.attempts < 5
    order by pe.created_at asc
    for update skip locked
    limit greatest(1, least(coalesce(p_limit,20),100))
  ), claimed as (
    update public.platform_events pe
    set processing_status = 'processing',
        attempts = pe.attempts + 1,
        locked_at = now(),
        last_error = null
    from candidates c
    where pe.id = c.id
    returning pe.*
  )
  select * from claimed;
end;
$$;

revoke all on function public.claim_platform_events_v1(integer) from public;
grant execute on function public.claim_platform_events_v1(integer) to service_role;

create index if not exists platform_events_claim_idx
  on public.platform_events(processing_status, available_at, locked_at, attempts, created_at)
  where processing_status in ('pending','failed','processing');
