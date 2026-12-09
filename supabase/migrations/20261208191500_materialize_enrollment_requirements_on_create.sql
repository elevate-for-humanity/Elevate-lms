-- Root fix: enrollment_requirements were materialized only by the one-time
-- migration 20260907130000, which covered the enrollments active on
-- 2026-09-07. Every enrollment created after that day — through any of the
-- creation paths (self-enroll checkout, admin create/import, application
-- approval, PARIS provisioning, payment fulfillment, bulk operations,
-- enrollment RPCs) — received zero requirement rows. The learner workspace
-- documents step (lib/learner/workspace.ts) reads only this table, so those
-- students saw 'blocked — Program staff are setting up the document
-- checklist' even when every required document was already approved, and
-- admin approval / grant-access hard-fail on an empty requirements list.
--
-- Materialize the rows at the single point every creation path passes
-- through: the program_enrollments insert itself. Row shape, status,
-- priority and the per-type NOT EXISTS guard are exactly migration
-- 20260907130000's, so a student whose step reads correctly today is
-- unaffected: the trigger fires only on new inserts and never rewrites
-- existing rows.

create or replace function public.materialize_enrollment_requirements()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  effective_slug text;
begin
  -- Dead-on-arrival rows (historical imports inserted already revoked or
  -- cancelled) need no document checklist.
  if new.revoked_at is not null or new.cancelled_at is not null then
    return new;
  end if;

  -- Resolve the program slug the same way the app does
  -- (lib/enrollments/getUserEnrollments): the programs row first, then the
  -- enrollment's own program_slug.
  select slug into effective_slug from public.programs where id = new.program_id;
  effective_slug := coalesce(effective_slug, new.program_slug);
  if effective_slug is null then
    return new;
  end if;

  insert into public.enrollment_requirements (enrollment_id, requirement_type, title, description, status, priority)
  select new.id, adt.document_type, coalesce(adt.name, adt.title), adt.description, 'pending', 'high'
  from public.apprentice_document_types adt
  where adt.program_slug = effective_slug and adt.is_required is true
  and not exists (
    select 1 from public.enrollment_requirements er
    where er.enrollment_id = new.id and er.requirement_type = adt.document_type
  );

  return new;
end;
$function$;

drop trigger if exists trg_materialize_enrollment_requirements on public.program_enrollments;
create trigger trg_materialize_enrollment_requirements
after insert on public.program_enrollments
for each row execute function public.materialize_enrollment_requirements();
