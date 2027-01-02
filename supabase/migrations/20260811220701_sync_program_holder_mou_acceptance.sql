-- 20260811220701_sync_program_holder_mou_acceptance: record of the migration applied to production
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

create or replace function public.sync_program_holder_mou_acceptance_v1()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.agreement_type <> 'program_holder_mou' then
    return new;
  end if;

  update public.program_holders
  set mou_signed = true,
      mou_signed_at = coalesce(mou_signed_at, new.accepted_at, now()),
      mou_status = 'signed'
  where user_id = new.user_id;

  if not found then
    raise exception 'No Program Holder record is linked to user %', new.user_id using errcode = '23503';
  end if;

  return new;
end;
$$;

revoke all on function public.sync_program_holder_mou_acceptance_v1() from public;

drop trigger if exists trg_sync_program_holder_mou_acceptance_v1 on public.license_agreement_acceptances;
create trigger trg_sync_program_holder_mou_acceptance_v1
after insert on public.license_agreement_acceptances
for each row
when (new.agreement_type = 'program_holder_mou')
execute function public.sync_program_holder_mou_acceptance_v1();

update public.program_holders ph
set mou_signed = true,
    mou_signed_at = coalesce(ph.mou_signed_at, accepted.accepted_at),
    mou_status = 'signed'
from (
  select user_id, min(accepted_at) as accepted_at
  from public.license_agreement_acceptances
  where agreement_type = 'program_holder_mou'
  group by user_id
) accepted
where ph.user_id = accepted.user_id
  and (ph.mou_signed is distinct from true or ph.mou_signed_at is null);
