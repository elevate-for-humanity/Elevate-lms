-- 20260822184307_link_agentic_application_documents: record of the migration applied to production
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
as $$
begin
  if new.target_type = 'application'
     and new.target_id is not null
     and (old.target_id is distinct from new.target_id) then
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
$$;
drop trigger if exists trg_link_agentic_application_documents on public.agentic_build_projects;
create trigger trg_link_agentic_application_documents
after update of target_id on public.agentic_build_projects
for each row execute function public.link_agentic_application_documents();
