-- 20260818222847_add_privileged_mfa_posture_report: record of the migration applied to production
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

create or replace function public.privileged_mfa_posture()
returns table(
  privileged_users bigint,
  users_with_verified_mfa bigint,
  users_without_verified_mfa bigint,
  verified_totp_factors bigint,
  verified_phone_factors bigint
)
language sql
security definer
set search_path = pg_catalog, public, auth
as $$
  with privileged as (
    select p.id
    from public.profiles p
    where lower(coalesce(p.role::text,'')) in ('super_admin','admin','org_admin','provider_admin','workforce_board_admin')
  ), factors as (
    select mf.user_id,
           count(*) filter (where mf.status = 'verified') as verified_count,
           count(*) filter (where mf.status = 'verified' and mf.factor_type = 'totp') as totp_count,
           count(*) filter (where mf.status = 'verified' and mf.factor_type = 'phone') as phone_count
    from auth.mfa_factors mf
    group by mf.user_id
  )
  select
    count(*)::bigint,
    count(*) filter (where coalesce(f.verified_count,0) > 0)::bigint,
    count(*) filter (where coalesce(f.verified_count,0) = 0)::bigint,
    coalesce(sum(f.totp_count),0)::bigint,
    coalesce(sum(f.phone_count),0)::bigint
  from privileged p
  left join factors f on f.user_id = p.id;
$$;

revoke all on function public.privileged_mfa_posture() from public, anon, authenticated;
grant execute on function public.privileged_mfa_posture() to service_role;
comment on function public.privileged_mfa_posture() is 'Service-role-only security posture summary for privileged accounts and verified MFA factors.';
