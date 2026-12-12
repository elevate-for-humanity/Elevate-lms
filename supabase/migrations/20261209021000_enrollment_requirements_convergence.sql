-- Enrollment-requirements CONVERGENCE for existing enrollments.
--
-- Root defect: materialize_enrollment_requirements() fires only from the
-- AFTER INSERT trigger on program_enrollments (migration 20261208191500), so
-- an enrollment that already exists never gains rows when the requirement
-- model (apprentice_document_types) changes or when it was materialized
-- under an older template. On 2026-12-09 the coordinator had to hand-insert
-- 25 rows for 5 legacy enrollments to converge production. This migration
-- is that same fix in durable, idempotent form: it materializes every
-- missing required document-type row for every active enrollment and then
-- projects document state onto the rows exactly the way
-- sync_enrollment_requirements_from_documents() (migration 20261208191600)
-- does for a single document write.
--
-- Scope widened 2026-12-10 (Elizabeth: application snags permanent fix):
-- the Dec-10 census found 43 missing requirement rows across 9
-- applied/payment_required enrollments — states the original
-- active-only scope missed, which is exactly how those students stalled.
-- Scope is now every non-terminal enrollment state:
-- coalesce(enrollment_state, status) in
-- ('active','enrolled','in_progress','pending','applied',
--  'payment_required','suspended') and neither revoked nor cancelled.
-- Dead-on-arrival rows are skipped, mirroring the trigger.
--
-- Idempotency: the insert carries a NOT EXISTS guard per
-- (enrollment_id, requirement_type) — the trigger's own guard — and every
-- projection update only moves rows forward (pending -> completed ->
-- verified; verified / not_applicable rows are never touched), so a second
-- run is a no-op and the first run against production inserts ZERO rows:
-- verified read-only on 2026-12-09, the insert's SELECT core returns 0
-- (the coordinator's Dec-9 reconciliation already materialized every
-- missing row). The projections are likewise convergent: on production
-- they would flip 21 requirement rows whose documents were approved
-- before the sync trigger existed (verified_at Sep-2026, never projected)
-- and stamp 1 enrollment's documents_submitted_at — the same projection
-- the coordinator applied by hand to the 5 reconciled enrollments.
--
-- The BEFORE INSERT scoping triggers on enrollment_requirements (funding /
-- program scoping) fire for the inserted rows exactly as they did for the
-- coordinator's hand reconciliation and for trigger materialization.

-- 1. Materialize missing required document-type rows, mirroring
--    materialize_enrollment_requirements() exactly: the program slug is
--    resolved the way the app resolves it (lib/enrollments/
--    getUserEnrollments — the programs row via program_id first, then the
--    enrollment's own program_slug), the row shape is
--    (title = coalesce(adt.name, adt.title), status 'pending',
--    priority 'high'), and the NOT EXISTS guard is per
--    (enrollment_id, requirement_type).
insert into public.enrollment_requirements (enrollment_id, requirement_type, title, description, status, priority)
select pe.id, adt.document_type, coalesce(adt.name, adt.title), adt.description, 'pending', 'high'
from public.program_enrollments pe
join public.apprentice_document_types adt
  on adt.program_slug = coalesce(
       (select p.slug from public.programs p where p.id = pe.program_id),
       pe.program_slug)
 and adt.is_required is true
where pe.revoked_at is null
  and pe.cancelled_at is null
  and coalesce(pe.enrollment_state, pe.status) in ('active', 'enrolled', 'in_progress', 'pending', 'applied', 'payment_required', 'suspended')
  and not exists (
    select 1 from public.enrollment_requirements er
    where er.enrollment_id = pe.id and er.requirement_type = adt.document_type
  );

-- 2. Project document state onto requirement rows, mirroring
--    sync_enrollment_requirements_from_documents(). Document -> enrollment
--    resolution matches the sync function: documents.enrollment_id first,
--    then the enrollment behind documents.requirement_id, then the
--    metadata enrollment_id the apprentice upload route writes; and the
--    enrollment must belong to the document's owner (pe.user_id or
--    pe.student_id = documents.user_id) — holder and staff documents never
--    move a student's checklist.
-- 2a. Approved documents (verification_status / status in
--     approved/verified/accepted, or verified = true) mark the matching
--     row 'verified', completed_at = coalesce(existing, the document's
--     verified_at, now()) — here the latest approved verified_at per
--     (enrollment, document_type).
update public.enrollment_requirements er
set status = 'verified',
    completed_at = coalesce(
      er.completed_at,
      (select max(d.verified_at)
       from public.documents d
       join public.program_enrollments pe
         on pe.id = er.enrollment_id
        and (pe.user_id = d.user_id or pe.student_id = d.user_id)
       where d.document_type = er.requirement_type
         and (lower(coalesce(d.verification_status, d.status, '')) in ('approved', 'verified', 'accepted')
              or d.verified is true)
         and coalesce(
               d.enrollment_id,
               (select er2.enrollment_id from public.enrollment_requirements er2 where er2.id = d.requirement_id),
               case
                 when coalesce(d.metadata ->> 'enrollment_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 then (d.metadata ->> 'enrollment_id')::uuid
               end
             ) = er.enrollment_id),
      now()),
    updated_at = now()
where er.status not in ('verified', 'not_applicable')
  and exists (
    select 1
    from public.documents d
    join public.program_enrollments pe
      on pe.id = er.enrollment_id
     and (pe.user_id = d.user_id or pe.student_id = d.user_id)
     and pe.revoked_at is null
     and pe.cancelled_at is null
     and coalesce(pe.enrollment_state, pe.status) in ('active', 'enrolled', 'in_progress', 'pending', 'applied', 'payment_required', 'suspended')
    where d.document_type = er.requirement_type
      and (lower(coalesce(d.verification_status, d.status, '')) in ('approved', 'verified', 'accepted')
           or d.verified is true)
      and coalesce(
            d.enrollment_id,
            (select er2.enrollment_id from public.enrollment_requirements er2 where er2.id = d.requirement_id),
            case
              when coalesce(d.metadata ->> 'enrollment_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then (d.metadata ->> 'enrollment_id')::uuid
            end
          ) = er.enrollment_id
  );

-- 2b. Submitted-state documents (pending / submitted / uploaded /
--     in_review, and not approved) mark a still-'pending' row 'completed'.
update public.enrollment_requirements er
set status = 'completed',
    updated_at = now()
where er.status = 'pending'
  and exists (
    select 1
    from public.documents d
    join public.program_enrollments pe
      on pe.id = er.enrollment_id
     and (pe.user_id = d.user_id or pe.student_id = d.user_id)
     and pe.revoked_at is null
     and pe.cancelled_at is null
     and coalesce(pe.enrollment_state, pe.status) in ('active', 'enrolled', 'in_progress', 'pending', 'applied', 'payment_required', 'suspended')
    where d.document_type = er.requirement_type
      and lower(coalesce(d.verification_status, d.status, '')) in ('pending', 'submitted', 'uploaded', 'in_review')
      and not (lower(coalesce(d.verification_status, d.status, '')) in ('approved', 'verified', 'accepted')
               or d.verified is true)
      and coalesce(
            d.enrollment_id,
            (select er2.enrollment_id from public.enrollment_requirements er2 where er2.id = d.requirement_id),
            case
              when coalesce(d.metadata ->> 'enrollment_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then (d.metadata ->> 'enrollment_id')::uuid
            end
          ) = er.enrollment_id
  );

-- 3. Stamp documents_submitted_at the way the sync function does: when an
--    enrollment has requirement rows and no incomplete row remains outside
--    the identity family (government_id / identity / photo_id / selfie),
--    stamp it with the completing document's verified_at — here the latest
--    approved document's verified_at among the documents that resolve to
--    this enrollment, falling back to now().
update public.program_enrollments pe
set documents_submitted_at = coalesce(
      (select max(d.verified_at)
       from public.documents d
       where (d.user_id = pe.user_id or d.user_id = pe.student_id)
         and (lower(coalesce(d.verification_status, d.status, '')) in ('approved', 'verified', 'accepted')
              or d.verified is true)
         and coalesce(
               d.enrollment_id,
               (select er.enrollment_id from public.enrollment_requirements er where er.id = d.requirement_id),
               case
                 when coalesce(d.metadata ->> 'enrollment_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 then (d.metadata ->> 'enrollment_id')::uuid
               end
             ) = pe.id),
      now())
where pe.documents_submitted_at is null
  and pe.revoked_at is null
  and pe.cancelled_at is null
  and coalesce(pe.enrollment_state, pe.status) in ('active', 'enrolled', 'in_progress', 'pending', 'applied', 'payment_required', 'suspended')
  and exists (
    select 1 from public.enrollment_requirements er
    where er.enrollment_id = pe.id
  )
  and not exists (
    select 1 from public.enrollment_requirements er
    where er.enrollment_id = pe.id
      and er.status not in ('verified', 'not_applicable')
      and er.requirement_type not in ('government_id', 'identity', 'photo_id', 'selfie')
  );

