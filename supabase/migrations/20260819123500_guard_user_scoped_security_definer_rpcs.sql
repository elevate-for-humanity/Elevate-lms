-- Replay guards (2027-01-02): each rename + wrapper-create pair below is
-- wrapped in a to_regprocedure existence check on its _internal target.
-- Production already carries every pair's end state (applied twin
-- 20260819123719 performed the renames; later migrations rewrapped the
-- public names onto the rpc_private schema), so the unguarded renames
-- failed with 42723. Where an _internal function is absent (a fresh
-- replay at this file's position), the original statements execute
-- unchanged.

create schema if not exists private;

create or replace function private.assert_self_or_staff(p_target uuid)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $$
declare v_role text;
begin
  if auth.role() = 'service_role' then return; end if;
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if auth.uid() = p_target then return; end if;
  select lower(coalesce(role,'')) into v_role from public.profiles where id = auth.uid();
  if v_role in ('admin','super_admin','staff') then return; end if;
  raise exception 'Not authorized for requested user' using errcode='42501';
end;
$$;
revoke all on function private.assert_self_or_staff(uuid) from public, anon, authenticated;

create or replace function private.assert_self_or_educator(p_target uuid)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $$
declare v_role text;
begin
  if auth.role() = 'service_role' then return; end if;
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if auth.uid() = p_target then return; end if;
  select lower(coalesce(role,'')) into v_role from public.profiles where id = auth.uid();
  if v_role in ('admin','super_admin','staff','instructor','program_holder','org_admin','provider_admin') then return; end if;
  raise exception 'Not authorized for requested user' using errcode='42501';
end;
$$;
revoke all on function private.assert_self_or_educator(uuid) from public, anon, authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.calculate_course_progress_internal(uuid,uuid)') IS NULL THEN
    EXECUTE 'alter function public.calculate_course_progress(uuid,uuid) rename to calculate_course_progress_internal';
    EXECUTE $fn$
    create function public.calculate_course_progress(p_user_id uuid, p_course_id uuid)
    returns integer language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return public.calculate_course_progress_internal(p_user_id,p_course_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.calculate_course_progress_internal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.calculate_course_progress(uuid,uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.can_access_lesson_internal(uuid,uuid)') IS NULL THEN
    EXECUTE 'alter function public.can_access_lesson(uuid,uuid) rename to can_access_lesson_internal';
    EXECUTE $fn$
    create function public.can_access_lesson(p_user_id uuid, p_lesson_id uuid)
    returns boolean language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return public.can_access_lesson_internal(p_user_id,p_lesson_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.can_access_lesson_internal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.can_access_lesson(uuid,uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.check_enrollment_access_internal(uuid,text)') IS NULL THEN
    EXECUTE 'alter function public.check_enrollment_access(uuid,text) rename to check_enrollment_access_internal';
    EXECUTE $fn$
    create function public.check_enrollment_access(p_user_id uuid, p_program_slug text default null)
    returns table(can_access_portal boolean, can_track_hours boolean, can_access_milady boolean, enrollment_status text, message text)
    language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return query select * from public.check_enrollment_access_internal(p_user_id,p_program_slug);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.check_enrollment_access_internal(uuid,text) from public, anon, authenticated;
grant execute on function public.check_enrollment_access(uuid,text) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.check_module_unlock_internal(uuid,uuid,uuid)') IS NULL THEN
    EXECUTE 'alter function public.check_module_unlock(uuid,uuid,uuid) rename to check_module_unlock_internal';
    EXECUTE $fn$
    create function public.check_module_unlock(p_user_id uuid, p_course_id uuid, p_module_id uuid)
    returns boolean language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return public.check_module_unlock_internal(p_user_id,p_course_id,p_module_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.check_module_unlock_internal(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.check_module_unlock(uuid,uuid,uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.check_onboarding_complete_internal(uuid)') IS NULL THEN
    EXECUTE 'alter function public.check_onboarding_complete(uuid) rename to check_onboarding_complete_internal';
    EXECUTE $fn$
    create function public.check_onboarding_complete(p_user_id uuid)
    returns boolean language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_staff(p_user_id);
      return public.check_onboarding_complete_internal(p_user_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.check_onboarding_complete_internal(uuid) from public, anon, authenticated;
grant execute on function public.check_onboarding_complete(uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.check_onboarding_completion_internal(uuid,text)') IS NULL THEN
    EXECUTE 'alter function public.check_onboarding_completion(uuid,text) rename to check_onboarding_completion_internal';
    EXECUTE $fn$
    create function public.check_onboarding_completion(p_user_id uuid, p_role text)
    returns boolean language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_staff(p_user_id);
      return public.check_onboarding_completion_internal(p_user_id,p_role);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.check_onboarding_completion_internal(uuid,text) from public, anon, authenticated;
grant execute on function public.check_onboarding_completion(uuid,text) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.evaluate_exam_readiness_internal(uuid,uuid)') IS NULL THEN
    EXECUTE 'alter function public.evaluate_exam_readiness(uuid,uuid) rename to evaluate_exam_readiness_internal';
    EXECUTE $fn$
    create function public.evaluate_exam_readiness(p_user_id uuid, p_program_id uuid)
    returns public.exam_readiness_result language plpgsql stable security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return public.evaluate_exam_readiness_internal(p_user_id,p_program_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.evaluate_exam_readiness_internal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.evaluate_exam_readiness(uuid,uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.is_program_completion_eligible_internal(uuid,uuid)') IS NULL THEN
    EXECUTE 'alter function public.is_program_completion_eligible(uuid,uuid) rename to is_program_completion_eligible_internal';
    EXECUTE $fn$
    create function public.is_program_completion_eligible(p_user_id uuid, p_program_id uuid)
    returns boolean language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_educator(p_user_id);
      return public.is_program_completion_eligible_internal(p_user_id,p_program_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.is_program_completion_eligible_internal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.is_program_completion_eligible(uuid,uuid) to authenticated;

-- Replay guard (2027-01-02): production already carries this rename's end
-- state (the _internal function exists; the public name was later rewrapped
-- onto the rpc_private schema by subsequent migrations), so the rename and
-- the wrapper creation are run only when the _internal function is absent
-- (the fresh-replay case); where present, both are skipped and the
-- REVOKE/GRANT below still apply. See the file header note.
DO $guard$
BEGIN
  IF to_regprocedure('public.verify_enrollment_complete_internal(uuid)') IS NULL THEN
    EXECUTE 'alter function public.verify_enrollment_complete(uuid) rename to verify_enrollment_complete_internal';
    EXECUTE $fn$
    create function public.verify_enrollment_complete(p_user_id uuid)
    returns table(requirement text, status text, verified boolean)
    language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    begin
      perform private.assert_self_or_staff(p_user_id);
      return query select * from public.verify_enrollment_complete_internal(p_user_id);
    end;$$
    $fn$;
  END IF;
END $guard$;
revoke all on function public.verify_enrollment_complete_internal(uuid) from public, anon, authenticated;
grant execute on function public.verify_enrollment_complete(uuid) to authenticated;
