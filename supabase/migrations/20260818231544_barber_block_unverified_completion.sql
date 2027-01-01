-- 20260818231544_barber_block_unverified_completion: record of the migration applied to production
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

create or replace function public.enforce_barber_appendix_a_completion()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
  v_ready boolean;
begin
  if new.program_slug='barber-apprenticeship'
     and lower(coalesce(new.enrollment_state,'')) in ('completed','graduated')
     and (tg_op='INSERT' or old.enrollment_state is distinct from new.enrollment_state) then
    select completion_ready into v_ready
    from public.barber_appendix_a_completion_readiness
    where enrollment_id=new.id;
    if coalesce(v_ready,false) is not true then
      raise exception 'Barber apprenticeship cannot be completed: Appendix A competencies, verified RTI categories/hours, and supervised placement are not all satisfied'
        using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_barber_appendix_a_completion() from public,anon,authenticated;

drop trigger if exists trg_enforce_barber_appendix_a_completion on public.program_enrollments;
create trigger trg_enforce_barber_appendix_a_completion
before insert or update of enrollment_state on public.program_enrollments
for each row execute function public.enforce_barber_appendix_a_completion();
