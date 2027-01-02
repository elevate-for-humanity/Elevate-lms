-- 20260822202008_agentic_application_human_review_handoff: record of the migration applied to production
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

create or replace function public.enqueue_agentic_application_human_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.target_type = 'application'
     and new.target_id is not null
     and coalesce((new.metadata ->> 'humanReviewRequired')::boolean, false) then
    if not exists (
      select 1 from public.follow_up_reminders r
       where r.application_id = new.target_id
         and r.type = 'paris_human_review'
         and r.status = 'pending'
    ) then
      insert into public.follow_up_reminders (application_id,type,note,due_at,status)
      values (
        new.target_id,
        'paris_human_review',
        coalesce(nullif(new.metadata ->> 'humanReviewReason', ''),'Applicant requested admissions staff assistance during the PARIS interview.'),
        now(),
        'pending'
      );
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function public.enqueue_agentic_application_human_review() from public, anon, authenticated;
grant execute on function public.enqueue_agentic_application_human_review() to service_role;
drop trigger if exists trg_agentic_application_human_review on public.agentic_build_projects;
create trigger trg_agentic_application_human_review
after insert or update of target_id, metadata on public.agentic_build_projects
for each row execute function public.enqueue_agentic_application_human_review();
