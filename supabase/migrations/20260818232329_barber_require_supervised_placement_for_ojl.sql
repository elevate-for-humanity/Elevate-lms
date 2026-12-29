-- 20260818232329_barber_require_supervised_placement_for_ojl: record of the migration applied to production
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

create or replace function public.enforce_barber_supervised_progress_entry()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user_id uuid;
  v_program_slug text;
  v_site_shop_id uuid;
  v_ok boolean;
begin
  select a.user_id into v_user_id from public.apprentices a where a.id=new.apprentice_id;
  if v_user_id is null then return new; end if;

  v_program_slug := coalesce(
    (select p.slug from public.programs p where p.id::text=lower(new.program_id) limit 1),
    (select p.slug from public.programs p where lower(p.slug)=lower(new.program_id) limit 1),
    lower(new.program_id)
  );
  if v_program_slug <> 'barber-apprenticeship' then return new; end if;

  select s.shop_id into v_site_shop_id from public.apprentice_sites s where s.id=new.site_id;
  if v_site_shop_id is null then
    raise exception 'Barber OJL requires a Host Shop site assignment' using errcode='23514';
  end if;

  select exists(
    select 1 from public.apprentice_placements ap
    where ap.student_id=v_user_id
      and ap.program_slug='barber-apprenticeship'
      and ap.status='active'
      and ap.shop_id=v_site_shop_id
      and ap.supervisor_user_id is not null
  ) into v_ok;

  if not coalesce(v_ok,false) then
    raise exception 'Barber OJL requires an active Host Shop placement with assigned 1:1 supervisor' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_barber_supervised_progress_entry() from public,anon,authenticated;

drop trigger if exists trg_enforce_barber_supervised_progress_entry on public.progress_entries;
create trigger trg_enforce_barber_supervised_progress_entry
before insert or update of apprentice_id,program_id,site_id on public.progress_entries
for each row execute function public.enforce_barber_supervised_progress_entry();
