-- 20260819123812_revoke_anon_execute_user_scoped_rpc_wrappers: record of the migration applied to production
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

revoke execute on function public.calculate_course_progress(uuid,uuid) from public, anon;
revoke execute on function public.can_access_lesson(uuid,uuid) from public, anon;
revoke execute on function public.check_enrollment_access(uuid,text) from public, anon;
revoke execute on function public.check_module_unlock(uuid,uuid,uuid) from public, anon;
revoke execute on function public.check_onboarding_complete(uuid) from public, anon;
revoke execute on function public.check_onboarding_completion(uuid,text) from public, anon;
revoke execute on function public.evaluate_exam_readiness(uuid,uuid) from public, anon;
revoke execute on function public.is_program_completion_eligible(uuid,uuid) from public, anon;
revoke execute on function public.verify_enrollment_complete(uuid) from public, anon;
grant execute on function public.calculate_course_progress(uuid,uuid) to authenticated;
grant execute on function public.can_access_lesson(uuid,uuid) to authenticated;
grant execute on function public.check_enrollment_access(uuid,text) to authenticated;
grant execute on function public.check_module_unlock(uuid,uuid,uuid) to authenticated;
grant execute on function public.check_onboarding_complete(uuid) to authenticated;
grant execute on function public.check_onboarding_completion(uuid,text) to authenticated;
grant execute on function public.evaluate_exam_readiness(uuid,uuid) to authenticated;
grant execute on function public.is_program_completion_eligible(uuid,uuid) to authenticated;
grant execute on function public.verify_enrollment_complete(uuid) to authenticated;
