-- Additive callback-owner fence. Preserve all existing repair rows and policies.
-- The operator pauses the existing monitor and drains old protected merge runs
-- before the migration-first deployment. Taking both locks checks that same
-- quiescence again at the schema boundary before retiring unsafe v1 writes.
do $quiescence$
begin
 lock table public.paris_autopilot_policy, public.paris_code_repairs in share row exclusive mode;
 if not exists(select 1 from public.paris_autopilot_policy where id=true and enabled=false)
    or exists(select 1 from public.paris_code_repairs
      where status='validating' and verification ? 'protectedMergeRequest')
 then raise exception 'PARIS_MERGE_V2_QUIESCENCE_REQUIRED'; end if;
end;
$quiescence$;

create or replace function public.claim_exact_paris_merge_owner_v2(
 p_id uuid,p_revision bigint,p_pr bigint,p_head text,p_run bigint,p_attempt integer,p_nonce text
) returns bigint language plpgsql set search_path='' as $$
declare
 r public.paris_code_repairs%rowtype;
 owner jsonb;
 next_revision bigint;
begin
 select * into r from public.paris_code_repairs where id=p_id for update;
 if not found or r.status is distinct from 'validating'
   or r.ledger_revision is distinct from p_revision or p_run is null or p_run<1
   or p_attempt is null or p_attempt<1 or p_pr is null or p_pr<1
   or coalesce(p_head,'')!~'^[a-f0-9]{40}$'
   or coalesce(p_nonce,'')!~'^[0-9a-f-]{36}$'
   or r.verification#>>'{protectedMergeRequest,nonce}' is distinct from p_nonce
   or r.verification#>>'{protectedMergeRequest,prNumber}' is distinct from p_pr::text
   or r.verification#>>'{protectedMergeRequest,headSha}' is distinct from p_head
   or r.verification#>>'{pullRequest,number}' is distinct from p_pr::text
   or r.verification#>>'{pullRequest,headSha}' is distinct from p_head
 then return null; end if;
 owner:=jsonb_build_object('runId',p_run,'runAttempt',p_attempt,'nonce',p_nonce,'prNumber',p_pr,'headSha',p_head);
 if r.verification->'protectedMergeOwner'=owner then return r.ledger_revision; end if;
 if r.verification ? 'protectedMergeOwner' or r.verification ? 'protectedMergeResult' then return null; end if;
 update public.paris_code_repairs
 set verification=jsonb_set(r.verification,'{protectedMergeOwner}',owner)
 where id=r.id returning ledger_revision into next_revision;
 return next_revision;
end;
$$;
revoke all on function public.claim_exact_paris_merge_owner_v2(uuid,bigint,bigint,text,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.claim_exact_paris_merge_owner_v2(uuid,bigint,bigint,text,bigint,integer,text) to service_role;

create or replace function public.record_exact_paris_merge_receipt_v2(
 p_id uuid,p_revision bigint,p_pr bigint,p_head text,p_run bigint,p_attempt integer,p_nonce text,p_receipt jsonb
) returns bigint language plpgsql set search_path='' as $$
declare
 r public.paris_code_repairs%rowtype;
 previous jsonb;
 receipt jsonb;
 prior_ci jsonb;
 next_revision bigint;
begin
 select * into r from public.paris_code_repairs where id=p_id for update;
 if not found or r.status is distinct from 'validating'
   or r.ledger_revision is distinct from p_revision
   or p_run is null or p_run<1 or p_attempt is null or p_attempt<1 or p_pr is null or p_pr<1
   or coalesce(p_head,'')!~'^[a-f0-9]{40}$' or coalesce(p_nonce,'')!~'^[0-9a-f-]{36}$'
   or r.verification->'protectedMergeOwner' is distinct from
     jsonb_build_object('runId',p_run,'runAttempt',p_attempt,'nonce',p_nonce,'prNumber',p_pr,'headSha',p_head)
   or r.verification#>>'{protectedMergeRequest,nonce}' is distinct from p_nonce
   or r.verification#>>'{protectedMergeRequest,prNumber}' is distinct from p_pr::text
   or r.verification#>>'{protectedMergeRequest,headSha}' is distinct from p_head
   or r.verification#>>'{pullRequest,number}' is distinct from p_pr::text
   or r.verification#>>'{pullRequest,headSha}' is distinct from p_head
   or jsonb_typeof(p_receipt->'merged') is distinct from 'boolean'
 then return null; end if;
 if p_receipt->'merged'='true'::jsonb and (
   coalesce(p_receipt->>'mergeCommitSha','')!~'^[a-f0-9]{40}$'
   or (r.release_sha is not null and r.release_sha is distinct from p_receipt->>'mergeCommitSha')
 ) then return null; end if;
 previous:=r.verification->'protectedMergeResult';
 if p_receipt->'ciIntent'='true'::jsonb then
  if previous->'merged' is distinct from 'true'::jsonb
    or p_receipt->'merged' is distinct from 'true'::jsonb
    or previous->>'mergeCommitSha' is distinct from p_receipt->>'mergeCommitSha' then return null; end if;
  prior_ci:=r.verification->'protectedMergeCiDisposition';
  if prior_ci is not null then return null; end if; -- Never repeat the dispatch reservation.
  update public.paris_code_repairs
    set verification=jsonb_set(r.verification,'{protectedMergeCiDisposition}',
      jsonb_build_object('state','requested','sha',previous->>'mergeCommitSha','requestedAt',statement_timestamp()))
    where id=r.id returning ledger_revision into next_revision;
  return next_revision;
 end if;
 receipt:=jsonb_strip_nulls(jsonb_build_object('merged',p_receipt->'merged',
    'mergeCommitSha',p_receipt->'mergeCommitSha','reason',p_receipt->'reason','reasons',p_receipt->'reasons',
    'runId',p_run,'runAttempt',p_attempt,'prNumber',p_pr,'headSha',p_head));
 if previous is not null then
  if previous-'at'=receipt then return r.ledger_revision; end if;
  return null; -- First current receipt is immutable; an exact replay is a no-op.
 end if;
 update public.paris_code_repairs
 set verification=jsonb_set(r.verification,'{protectedMergeResult}',receipt||jsonb_build_object('at',statement_timestamp()))
 where id=r.id returning ledger_revision into next_revision;
 return next_revision;
end;
$$;
revoke all on function public.record_exact_paris_merge_receipt_v2(uuid,bigint,bigint,text,bigint,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_exact_paris_merge_receipt_v2(uuid,bigint,bigint,text,bigint,integer,text,jsonb) to service_role;

-- The old endpoint cannot authenticate a reservation, owner attempt or
-- ledger revision. Keep its signature for fail-closed rolling deployment.
create or replace function public.record_exact_paris_merge_receipt_v1(
 p_id uuid,p_pr_number bigint,p_head_sha text,p_run_id bigint,p_receipt jsonb
) returns boolean language sql set search_path='' as $$
 select false
$$;
revoke all on function public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb) to service_role;
