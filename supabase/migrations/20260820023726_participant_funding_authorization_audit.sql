-- 20260820023726_participant_funding_authorization_audit: record of the migration applied to production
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

create table if not exists public.participant_funding_authorization_audit (
  id bigint generated always as identity primary key,
  authorization_id uuid not null,
  participant_id uuid not null,
  program_id uuid,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_row jsonb,
  new_row jsonb,
  changed_at timestamptz not null default now(),
  changed_by uuid default auth.uid(),
  txid bigint not null default txid_current()
);

create index if not exists idx_participant_funding_auth_audit_auth on public.participant_funding_authorization_audit(authorization_id, changed_at);
create index if not exists idx_participant_funding_auth_audit_participant on public.participant_funding_authorization_audit(participant_id, changed_at);

alter table public.participant_funding_authorization_audit enable row level security;

create or replace function public.audit_participant_funding_authorization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.participant_funding_authorization_audit(
      authorization_id, participant_id, program_id, action, old_row, new_row, changed_by
    ) values (
      new.id, new.participant_id, new.program_id, 'INSERT', null, to_jsonb(new), auth.uid()
    );
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.participant_funding_authorization_audit(
      authorization_id, participant_id, program_id, action, old_row, new_row, changed_by
    ) values (
      new.id, new.participant_id, new.program_id, 'UPDATE', to_jsonb(old), to_jsonb(new), auth.uid()
    );
    return new;
  else
    insert into public.participant_funding_authorization_audit(
      authorization_id, participant_id, program_id, action, old_row, new_row, changed_by
    ) values (
      old.id, old.participant_id, old.program_id, 'DELETE', to_jsonb(old), null, auth.uid()
    );
    return old;
  end if;
end;
$$;

drop trigger if exists trg_audit_participant_funding_authorization on public.participant_funding_authorizations;
create trigger trg_audit_participant_funding_authorization
after insert or update or delete on public.participant_funding_authorizations
for each row execute function public.audit_participant_funding_authorization();

revoke insert, update, delete, truncate on public.participant_funding_authorization_audit from anon, authenticated;

comment on table public.participant_funding_authorization_audit is 'Append-only audit history for participant funding authorization changes. Direct client mutation is revoked.';
