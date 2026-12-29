-- 20260819120220_enrollment_eligibility_caller_guard_20260819: record of the migration applied to production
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

begin;

create or replace function public.can_user_enroll(
  p_user_id uuid,
  p_program_id uuid,
  p_license_key text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_license record;
  v_existing_enrollment record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and (auth.uid() is null or auth.uid() is distinct from p_user_id) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_existing_enrollment
  from public.enrollments
  where student_id = p_user_id
    and program_id = p_program_id
    and status in ('active', 'pending');

  if found then
    return jsonb_build_object('can_enroll', false, 'reason', 'Already enrolled in this program');
  end if;

  if p_license_key is not null then
    select * into v_license from public.program_licenses where license_key = p_license_key;
    if not found then return jsonb_build_object('can_enroll', false, 'reason', 'Invalid license key'); end if;
    if v_license.status <> 'active' then return jsonb_build_object('can_enroll', false, 'reason', 'License is not active'); end if;
    if v_license.expires_at is not null and v_license.expires_at < now() then return jsonb_build_object('can_enroll', false, 'reason', 'License has expired'); end if;
    if v_license.max_enrollments is not null and v_license.current_enrollments >= v_license.max_enrollments then return jsonb_build_object('can_enroll', false, 'reason', 'License enrollment limit reached'); end if;
  end if;

  return jsonb_build_object('can_enroll', true, 'reason', null);
end;
$function$;

revoke all on function public.can_user_enroll(uuid, uuid, text) from public, anon;
grant execute on function public.can_user_enroll(uuid, uuid, text) to authenticated, service_role;

commit;
