-- Companion to 20261208191500: creating the requirement rows is only half
-- the circuit. Documents uploaded through the apprentice documents page
-- (POST /api/apprentice/documents) are written to the documents table —
-- auto-approved on arrival under the standing rule (present + uploaded =
-- approved, 2026-11-26) — and nothing ever wrote that outcome back to
-- enrollment_requirements, so the learner workspace documents step stayed
-- 'missing' until staff happened to resolve a review-queue item. The LMS
-- upload route could not substitute: it 404s without a pre-existing
-- requirement row and only serves its own submissions.
--
-- This trigger projects the documents state onto the enrollment's
-- requirement rows at the single point every upload/approval path passes
-- through: a write to the documents table itself.
--   * an approved/verified document verifies its requirement row;
--   * a submitted (not yet decided) document marks its row 'completed' —
--     the exact states the LMS upload route writes by hand;
--   * flips are forward-only: approved evidence is immutable, so a later
--     pending copy never moves a verified row backwards;
--   * when the last gating row verifies, the enrollment's
--     documents_submitted_at is stamped (the enrollment gate reads only
--     that column for its documents step; a fully verified student must
--     not be sent back to 'Submit Required Documents'). Photo items never
--     gate progression (owner policy, 2026-12-07) and do not hold the
--     stamp — the same exception admin approval applies.

create or replace function public.sync_enrollment_requirements_from_documents()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  target_enrollment uuid;
  doc_state text;
  is_approved boolean;
begin
  doc_state := lower(coalesce(new.verification_status, new.status, ''));
  is_approved := doc_state in ('approved', 'verified', 'accepted') or new.verified is true;

  -- Only learner document states move requirement rows.
  if not is_approved and doc_state not in ('pending', 'submitted', 'uploaded', 'in_review') then
    return new;
  end if;

  -- Resolve the enrollment this document belongs to: the explicit link
  -- columns first, then the metadata the apprentice upload route writes.
  target_enrollment := coalesce(
    new.enrollment_id,
    (select er.enrollment_id from public.enrollment_requirements er where er.id = new.requirement_id),
    case
      when coalesce(new.metadata ->> 'enrollment_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then (new.metadata ->> 'enrollment_id')::uuid
    end
  );
  if target_enrollment is null then
    return new;
  end if;

  -- The enrollment must belong to the document's owner; holder and staff
  -- documents never move a student's checklist.
  if not exists (
    select 1 from public.program_enrollments pe
    where pe.id = target_enrollment
      and (pe.user_id = new.user_id or pe.student_id = new.user_id)
  ) then
    return new;
  end if;

  if is_approved then
    update public.enrollment_requirements er
    set status = 'verified',
        completed_at = coalesce(er.completed_at, new.verified_at, now()),
        updated_at = now()
    where er.enrollment_id = target_enrollment
      and er.requirement_type = new.document_type
      and er.status not in ('verified', 'not_applicable');

    update public.program_enrollments pe
    set documents_submitted_at = coalesce(new.verified_at, now())
    where pe.id = target_enrollment
      and pe.documents_submitted_at is null
      and exists (
        select 1 from public.enrollment_requirements er
        where er.enrollment_id = target_enrollment
      )
      and not exists (
        select 1 from public.enrollment_requirements er
        where er.enrollment_id = target_enrollment
          and er.status not in ('verified', 'not_applicable')
          and er.requirement_type not in ('government_id', 'identity', 'photo_id', 'selfie')
      );
  else
    update public.enrollment_requirements er
    set status = 'completed', updated_at = now()
    where er.enrollment_id = target_enrollment
      and er.requirement_type = new.document_type
      and er.status = 'pending';
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_sync_enrollment_requirements_from_documents on public.documents;
create trigger trg_sync_enrollment_requirements_from_documents
after insert or update of status, verification_status, verified, verified_at on public.documents
for each row execute function public.sync_enrollment_requirements_from_documents();
