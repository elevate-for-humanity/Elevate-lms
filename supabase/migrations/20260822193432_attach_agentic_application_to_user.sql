-- 20260822193432_attach_agentic_application_to_user: record of the migration applied to production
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

create or replace function public.link_agentic_application_documents()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  app_email text;
  app_program text;
  app_user_id uuid;
  interview_email text;
  interview_program text;
begin
  if new.target_type = 'application'
     and new.target_id is not null
     and (old.target_id is distinct from new.target_id) then

    select
      lower(trim(coalesce(a.normalized_email, a.email, ''))),
      coalesce(nullif(a.program_slug, ''), nullif(a.program_interest, ''), ''),
      a.user_id
      into app_email, app_program, app_user_id
      from public.applications a
     where a.id = new.target_id;

    if not found then
      raise exception 'Agentic application link target does not exist';
    end if;

    interview_email := lower(trim(coalesce(
      new.metadata -> 'applicationInterviewState' -> 'answers' ->> 'email',
      ''
    )));
    interview_program := coalesce(
      new.metadata -> 'applicationInterviewState' -> 'answers' ->> 'program',
      ''
    );

    if interview_email = '' or app_email = '' or interview_email <> app_email then
      raise exception 'Agentic application link identity mismatch';
    end if;

    if interview_program = '' or app_program = '' or interview_program <> app_program then
      raise exception 'Agentic application link program mismatch';
    end if;

    if app_user_id is not null then
      new.user_id := app_user_id;
    end if;

    update public.documents
       set application_id = new.target_id,
           owner_type = 'application',
           owner_id = new.target_id,
           metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
             'agentic_project_id', new.id,
             'linked_to_application_at', now(),
             'requires_authorized_review', true
           ),
           updated_at = now()
     where owner_type = 'agentic_application'
       and owner_id = new.id
       and application_id is null;
  end if;

  return new;
end;
$function$;

revoke all on function public.link_agentic_application_documents() from public, anon, authenticated;
grant execute on function public.link_agentic_application_documents() to service_role;
