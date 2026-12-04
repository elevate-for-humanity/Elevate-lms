-- The existing repair controller's snapshots need a monotonic revision,
-- independent of clocks and of the execution worker's attempt counter.
alter table public.paris_code_repairs add column if not exists ledger_revision bigint not null default 0;
create or replace function public.advance_paris_repair_ledger_revision_v1()
returns trigger
language plpgsql
set search_path=''
as $$
begin
  new.ledger_revision:=old.ledger_revision+1;
  return new;
end;
$$;
revoke all on function public.advance_paris_repair_ledger_revision_v1() from public,anon,authenticated;
drop trigger if exists advance_paris_repair_ledger_revision on public.paris_code_repairs;
create trigger advance_paris_repair_ledger_revision before update on public.paris_code_repairs
for each row execute function public.advance_paris_repair_ledger_revision_v1();

-- A signed callback may annotate only the exact durable merge intent. It
-- cannot replace deployment, runtime or release verification evidence.
create or replace function public.record_exact_paris_merge_receipt_v1(
  p_id uuid, p_pr_number bigint, p_head_sha text, p_run_id bigint, p_receipt jsonb
) returns boolean
language plpgsql
set search_path=''
as $$
declare
  r public.paris_code_repairs%rowtype;
  previous jsonb;
  receipt jsonb;
begin
  select * into r from public.paris_code_repairs where id=p_id for update;
  if not found or p_pr_number is null or p_pr_number<1 or p_run_id is null or p_run_id<1
    or p_head_sha is null or p_head_sha !~ '^[a-f0-9]{40}$'
    or r.verification->'protectedMergeRequest'->>'prNumber' is distinct from p_pr_number::text
    or r.verification->'protectedMergeRequest'->>'headSha' is distinct from p_head_sha
    or r.verification->'pullRequest'->>'number' is distinct from p_pr_number::text
    or r.verification->'pullRequest'->>'headSha' is distinct from p_head_sha then return false; end if;
  if coalesce(jsonb_typeof(p_receipt->'merged'),'')<>'boolean' then return false; end if;
  if p_receipt->'merged'='true'::jsonb and (
    coalesce(p_receipt->>'mergeCommitSha','') !~ '^[a-f0-9]{40}$'
    or (r.release_sha is not null and r.release_sha is distinct from p_receipt->>'mergeCommitSha')
  ) then return false; end if;
  previous:=coalesce(r.verification->'protectedMergeResult','{}'::jsonb);
  if previous->>'runId' is not null and previous->>'runId' <> p_run_id::text then return false; end if;
  if previous->'merged'='true'::jsonb and p_receipt->'merged'<>'true'::jsonb then return false; end if;
  if previous->>'mergeCommitSha' is not null and previous->>'mergeCommitSha' is distinct from p_receipt->>'mergeCommitSha' then return false; end if;
  if previous->>'reason' in ('PARIS_MERGE_MAIN_CI_DISPATCH_FAILED') and
    coalesce(p_receipt->>'reason','') is distinct from previous->>'reason' then return true; end if;
  receipt:=previous || (jsonb_strip_nulls(p_receipt)-'at') || jsonb_build_object('runId',p_run_id,'prNumber',p_pr_number,'headSha',p_head_sha);
  if receipt is not distinct from previous then return true; end if;
  receipt:=receipt || jsonb_build_object('at',coalesce(p_receipt->>'at',statement_timestamp()::text));
  update public.paris_code_repairs
    set verification=jsonb_set(coalesce(verification,'{}'::jsonb),'{protectedMergeResult}',receipt,true)
  where id=r.id;
  return true;
end;
$$;
revoke all on function public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb) to service_role;
