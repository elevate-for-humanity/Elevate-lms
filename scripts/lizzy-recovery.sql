-- scripts/lizzy-recovery.sql
--
-- Item 3 (PARIS unification): stranded-LIZZY recovery disposition —
-- SQL equivalent of lib/ai/lizzy/recovery.ts (the canonical, unit-tested
-- routine). For parent execution ONLY, in the signed-in Supabase SQL
-- editor against production project cuxzzpsyufcewtmicszk, AFTER the
-- Lizzy engine branch is merged and deployed.
--
-- Baseline (live, Dec 6 2026): LIZZY ai_tasks — failed 107,
-- awaiting_approval 27, blocked 21, completed 142, queued 19,
-- running 4 (all openhands.execute, Nov 23–24), cancelled 1.
--
-- Rules (identical to classifyLizzyRecovery):
--   * awaiting_approval rows are NEVER touched (human decisions).
--   * Rows already stamped result_json.lizzy_recovery are never
--     re-processed (idempotent — safe to re-run this whole file).
--   * WRITE-OFF -> status 'cancelled' + reason in error_message and
--     result_json.lizzy_recovery.
--   * REQUEUE   -> status 'queued', error/started/completed cleared,
--     disposition stamped in result_json.lizzy_recovery; the deployed
--     Lizzy engine drains 'queued' on the autopilot tick.
--
-- Run the SELECT at the bottom FIRST (dry-run counts), compare with
-- the disposition table in the Item 3 footnote, then run the UPDATEs
-- inside the transaction. Do not edit the rules here without editing
-- lib/ai/lizzy/recovery.ts and its tests to match.

-- ============ DRY-RUN COUNTS (run first, expect the footnote table) ============
-- select status, tool_name, count(*) from public.ai_tasks
-- where agent_type = 'LIZZY'
--   and (result_json -> 'lizzy_recovery') is null
-- group by 1, 2 order by 1, 3 desc;

begin;

-- ============ WRITE-OFF: failed/queued on the retired OpenHands tool ============
update public.ai_tasks
set status = 'cancelled',
    error_message = 'OPENHANDS_RETIRED: Failed/queued on openhands.execute, a retired provider with no execution path. Written off by lizzy-recovery-v1; historical row preserved.',
    completed_at = now(),
    result_json = coalesce(result_json, '{}'::jsonb) || jsonb_build_object(
      'lizzy_recovery', jsonb_build_object(
        'recovery', 'lizzy-recovery-v1', 'disposition', 'WRITE_OFF',
        'reason', 'OPENHANDS_RETIRED', 'from_status', status,
        'from_tool', tool_name, 'at', now())),
    updated_at = now()
where agent_type = 'LIZZY'
  and status in ('failed', 'queued', 'planning', 'pending')
  and tool_name = 'openhands.execute'
  and (result_json -> 'lizzy_recovery') is null;

-- ============ WRITE-OFF: the 4 stuck running OpenHands rows (Nov 23–24) ============
update public.ai_tasks
set status = 'cancelled',
    error_message = 'STALE_RUNNING_OPENHANDS_RETIRED: Stuck running on openhands.execute, a retired provider; its receipt can never settle. Written off by lizzy-recovery-v1.',
    completed_at = now(),
    result_json = coalesce(result_json, '{}'::jsonb) || jsonb_build_object(
      'lizzy_recovery', jsonb_build_object(
        'recovery', 'lizzy-recovery-v1', 'disposition', 'WRITE_OFF',
        'reason', 'STALE_RUNNING_OPENHANDS_RETIRED', 'from_status', status,
        'from_tool', tool_name, 'at', now())),
    updated_at = now()
where agent_type = 'LIZZY'
  and status = 'running'
  and tool_name = 'openhands.execute'
  and coalesce(started_at, created_at) < now() - interval '6 hours'
  and (result_json -> 'lizzy_recovery') is null;

-- ============ WRITE-OFF: browser.execute failed/queued (session-bound) ============
update public.ai_tasks
set status = 'cancelled',
    error_message = 'BROWSER_SESSION_NOT_REPLAYABLE: browser.execute work is session-bound and the original session is gone. Written off by lizzy-recovery-v1.',
    completed_at = now(),
    result_json = coalesce(result_json, '{}'::jsonb) || jsonb_build_object(
      'lizzy_recovery', jsonb_build_object(
        'recovery', 'lizzy-recovery-v1', 'disposition', 'WRITE_OFF',
        'reason', 'BROWSER_SESSION_NOT_REPLAYABLE', 'from_status', status,
        'from_tool', tool_name, 'at', now())),
    updated_at = now()
where agent_type = 'LIZZY'
  and status in ('failed', 'queued', 'planning', 'pending')
  and tool_name = 'browser.execute'
  and (result_json -> 'lizzy_recovery') is null;

-- ============ WRITE-OFF: blocked rows (capability unavailable) ============
update public.ai_tasks
set status = 'cancelled',
    error_message = 'BLOCKED_CAPABILITY_UNAVAILABLE: Blocked because a required capability was unavailable; re-running without it restored would strand the row again. Written off by lizzy-recovery-v1.',
    completed_at = now(),
    result_json = coalesce(result_json, '{}'::jsonb) || jsonb_build_object(
      'lizzy_recovery', jsonb_build_object(
        'recovery', 'lizzy-recovery-v1', 'disposition', 'WRITE_OFF',
        'reason', 'BLOCKED_CAPABILITY_UNAVAILABLE', 'from_status', status,
        'from_tool', tool_name, 'at', now())),
    updated_at = now()
where agent_type = 'LIZZY'
  and status = 'blocked'
  and (result_json -> 'lizzy_recovery') is null;

-- ============ REQUEUE: failed/queued on supported production tools ============
-- courses.generate + studio.engineering.execute, retry budget 3 attempts.
update public.ai_tasks
set status = 'queued',
    error_message = null,
    started_at = null,
    completed_at = null,
    result_json = coalesce(result_json, '{}'::jsonb) || jsonb_build_object(
      'lizzy_recovery', jsonb_build_object(
        'recovery', 'lizzy-recovery-v1', 'disposition', 'REQUEUE',
        'reason', 'FAILED_OR_STRANDED_SUPPORTED_TOOL', 'from_status', status,
        'from_tool', tool_name, 'at', now())),
    updated_at = now()
where agent_type = 'LIZZY'
  and status in ('failed', 'queued', 'planning', 'pending')
  and tool_name in ('courses.generate', 'studio.engineering.execute')
  and coalesce(attempts, 0) < 3
  and (result_json -> 'lizzy_recovery') is null;

-- NOTE: rows in any other class (failed/queued with a null, unregistered
-- or non-idempotent tool; stale running on a supported tool) are handled
-- by the TS routine (applyLizzyRecovery), which consults the live tool
-- registry. If the parent runs ONLY this SQL, those residual rows stay
-- untouched — run the verification SELECT below and report them rather
-- than guessing.

-- ============ VERIFY (expect: awaiting_approval still 27, untouched) ============
-- select status, count(*) from public.ai_tasks
-- where agent_type = 'LIZZY' group by 1 order by 2 desc;
-- select result_json -> 'lizzy_recovery' ->> 'disposition' as disposition,
--        result_json -> 'lizzy_recovery' ->> 'reason' as reason, count(*)
-- from public.ai_tasks where agent_type = 'LIZZY'
--   and (result_json -> 'lizzy_recovery') is not null
-- group by 1, 2 order by 3 desc;

commit;
