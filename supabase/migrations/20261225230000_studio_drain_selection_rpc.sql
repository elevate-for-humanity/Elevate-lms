-- Studio step drain selection (Dec 25, 2026).
--
-- The drain (lib/devstudio/studio-step-drain.ts) selected its work
-- through PostgREST jsonb-expression filters —
-- .in('context->>invicta_execution_kind', ...) for the Invicta lane and
-- .not('context->>plan_id', 'is', null) for checkpoint candidates.
-- In production those filters never surfaced admitted runs: on
-- Dec 25, 2026 a workspace-inspection run sat at 'planning' with a
-- 'pending' step for over 80 minutes across ~17 five-minute drain
-- ticks that completed with no recorded error, while the identical
-- predicates in SQL matched the run immediately and the claim RPC
-- (claim_invicta_workspace_inspection_v1) succeeded on first call.
-- The producer (admit_invicta_workspace_inspection_v1) and the claim
-- already live in SQL; the selection now lives here too, so the
-- contract between who writes a run and who selects it is one SQL
-- definition that cannot drift from the data it selects.
--
-- Lane 0: admitted Invicta customer runs (workspace inspections, plus
-- candidate patches when the caller enables them), oldest first.
-- Lane 1: checkpointed platform runs (a plan_id in context), oldest
-- first, excluding any run already selected in lane 0.
-- The caller bounds how many of the returned runs it examines per
-- pass; inspections always sort ahead of platform candidates so an
-- admitted customer check is never starved by older stranded graphs.

create or replace function public.select_studio_drain_runs_v1(
  p_kinds text[],
  p_candidate_limit integer,
  p_inspection_limit integer
)
returns table(
  lane integer,
  id uuid,
  user_id uuid,
  organization_id uuid,
  conversation_id uuid,
  context jsonb,
  created_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  with inspections as (
    select 0 as lane, r.id, r.user_id, r.organization_id,
           r.conversation_id, r.context, r.created_at
      from public.studio_runs r
     where r.status in ('planning', 'executing')
       and r.context ->> 'invicta_execution_kind' = any (p_kinds)
     order by r.created_at asc
     limit greatest(p_inspection_limit, 0)
  ),
  candidates as (
    select 1 as lane, r.id, r.user_id, r.organization_id,
           r.conversation_id, r.context, r.created_at
      from public.studio_runs r
     where r.status in ('planning', 'executing', 'blocked')
       and r.context ->> 'plan_id' is not null
       and r.id not in (select i.id from inspections i)
     order by r.created_at asc
     limit greatest(p_candidate_limit, 0)
  )
  select s.lane, s.id, s.user_id, s.organization_id,
         s.conversation_id, s.context, s.created_at
    from (
      select * from inspections
      union all
      select * from candidates
    ) s
   order by s.lane asc, s.created_at asc;
$$;
