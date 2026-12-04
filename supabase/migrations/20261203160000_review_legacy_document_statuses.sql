-- Fix the documents stuck in "Unknown" status in the admin review queue
-- (found Dec 3, 2026: 5 rows — 4 Prestige workbooks + 1 OCTS email record).
--
-- Root cause, two parts:
-- 1. Rows whose `status` is NULL or a value outside the review workflow
--    ('active' is written by the SAM/minority-certification prefill routes
--    and the admin Document Center for generated/stored outputs) normalize
--    to 'unknown', and the review UI had no way to action them.
-- 2. `review_document_with_audit` only accepted rows already in a pending
--    state, so even a staff member who opened one could not record a
--    decision on it.
--
-- This migration:
-- a. Moves reviewable-but-unrecognized rows that actually have a stored
--    file back to 'pending', so they enter the normal queue with working
--    Approve/Reject controls. System-generated outputs (grant prefill,
--    minority-certification drafts, Document Center files) are excluded —
--    they are not learner uploads and the review page filters them out of
--    the queue by type instead.
-- b. Widens `review_document_with_audit` to accept any row that is not
--    already in a terminal state (approved/accepted/verified/rejected/
--    denied), so staff can disposition legacy rows. Approving still
--    requires a stored file — that gate lives in the review API route,
--    which only runs the file preflight for approvals. Rejecting a
--    file-less row is now possible, which is how broken rows (0.00 MB,
--    "No file could be opened from private storage") get cleared.
-- Rows with no stored file are deliberately NOT backfilled: their status
-- stays 'unknown' until a staff member rejects them with a reason.
-- Nothing here deletes a row or a stored file.

update public.documents
set status = 'pending'
where (
  status is null
  or status not in (
    'pending', 'pending_review', 'submitted', 'uploaded',
    'approved', 'accepted', 'verified', 'rejected', 'denied'
  )
)
and document_type not in (
  'grant_prefill_docx', 'grant_prefill_pdf',
  'minority_certification_docx', 'minority_certification_pdf',
  'admin-documents'
)
and (
  nullif(btrim(file_path), '') is not null
  or nullif(btrim(storage_path), '') is not null
  or nullif(btrim(metadata ->> 'storage_path'), '') is not null
  or (
    nullif(btrim(file_url), '') is not null
    and file_url not ilike 'http://%'
    and file_url not ilike 'https://%'
    and file_url not like '/%'
    and file_url not like '%..%'
  )
);

-- Same transactional contract as 20260908094000, except the status gate now
-- accepts any non-terminal row instead of only pending ones, so legacy
-- "unknown" rows can be dispositioned. Terminal rows still cannot be
-- re-reviewed.
create or replace function public.review_document_with_audit(
  p_document_id uuid,
  p_action text,
  p_actor_id uuid,
  p_rejection_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  reviewed_document public.documents%rowtype;
begin
  if p_document_id is null or p_actor_id is null then
    raise exception 'document and actor are required';
  end if;

  if p_action not in ('approve', 'reject') then
    raise exception 'invalid document review action';
  end if;

  if p_action = 'reject' and nullif(btrim(p_rejection_reason), '') is null then
    raise exception 'a rejection reason is required';
  end if;

  if not exists (select 1 from auth.users where id = p_actor_id) then
    raise exception 'review actor does not exist';
  end if;

  update public.documents
  set
    status = case when p_action = 'approve' then 'approved' else 'rejected' end,
    verification_status = case when p_action = 'approve' then 'verified' else 'rejected' end,
    verified = p_action = 'approve',
    verified_by = case
      when p_action = 'approve' and exists (
        select 1 from public.profiles where id = p_actor_id
      ) then p_actor_id
      else null
    end,
    verified_at = case when p_action = 'approve' then now() else null end,
    reviewed_by = p_actor_id,
    reviewed_at = now(),
    rejection_reason = case when p_action = 'reject' then btrim(p_rejection_reason) else null end
  where id = p_document_id
    and (
      status is null
      or status not in ('approved', 'accepted', 'verified', 'rejected', 'denied')
    )
  returning * into reviewed_document;

  if reviewed_document.id is null then
    raise exception 'document was not found or was already reviewed';
  end if;

  insert into public.audit_logs (
    action,
    actor_id,
    target_type,
    target_id,
    metadata
  ) values (
    'api:post:/api/admin/documents/review',
    p_actor_id,
    'documents',
    p_document_id::text,
    jsonb_build_object(
      'decision', p_action,
      'transactional', true,
      'operation', 'review'
    )
  );

  return to_jsonb(reviewed_document);
end;
$$;

revoke all on function public.review_document_with_audit(uuid, text, uuid, text) from public;
grant execute on function public.review_document_with_audit(uuid, text, uuid, text) to service_role;

comment on function public.review_document_with_audit(uuid, text, uuid, text) is
  'Atomically approves or rejects one unreviewed document and appends the required audit record.';
