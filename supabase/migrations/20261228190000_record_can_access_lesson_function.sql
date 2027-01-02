-- rpc_private.can_access_lesson(uuid, uuid): record the PRODUCTION
-- definition of the function.
--
-- Why this file exists (student-view audit, Dec 28, 2026): this
-- function is called by public.can_access_lesson in three tracked
-- migrations (20261027202813_course_weekly_progressive_release.sql,
-- 20261118212718_assigned_educator_materials_read_and_holder_course_mapping.sql,
-- 20261118220143_assigned_educator_server_reads_and_pacing.sql), yet no
-- migration, script, or bundle file in the repo defines it. The only
-- CREATE FUNCTION statements for it anywhere in the repo are two test
-- stubs that fake it as SELECT false
-- (scripts/ops/assigned-educator-access.test.mjs,
-- tests/unit/hvac-lesson-authorization.test.ts). The real body existed
-- only in the live production database. This file records it.
--
-- Source: live production pg_get_functiondef, read on 2026-12-28. The
-- complete definition is under 1,500 characters and was read in a
-- single chunk; it is reproduced verbatim below.
--
-- Safety: CREATE OR REPLACE FUNCTION restating the identical
-- production definition. No destructive statements, no data movement.
-- Applying this file to production changes nothing there; on a fresh
-- database it creates the function production runs.
--
-- Dependencies (both DEFINED in the repo; neither is restated here):
-- * private.assert_self_or_educator(uuid) -- created by
--   20260819123500_guard_user_scoped_security_definer_rpcs.sql and
--   restated by 20260819134500_scope_educator_access_helper.sql.
-- * public.can_access_lesson_internal(uuid, uuid) -- created by rename
--   in 20260819123500_guard_user_scoped_security_definer_rpcs.sql,
--   which renamed public.can_access_lesson(uuid, uuid) to
--   can_access_lesson_internal; the renamed body is the public
--   function's definition of that date, founded in
--   20260403000002_access_control.sql.
-- The pattern mirrors the public wrapper the same August 2026 guard
-- migration created: assert the caller, then delegate to the internal
-- function. The rpc_private twin was evidently created out of band;
-- this file ends that.
--
-- Grants: the Dec 28 read captured the function definition only, not
-- its ACL. This file intentionally sets no grants, so applying it
-- cannot widen or narrow who may execute the function.

CREATE SCHEMA IF NOT EXISTS rpc_private;

CREATE OR REPLACE FUNCTION rpc_private.can_access_lesson(p_user_id uuid, p_lesson_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  perform private.assert_self_or_educator(p_user_id);
  return public.can_access_lesson_internal(p_user_id,p_lesson_id);
end;$function$;
