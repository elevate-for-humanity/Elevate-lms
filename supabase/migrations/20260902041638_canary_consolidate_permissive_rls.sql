-- 20260902041638_canary_consolidate_permissive_rls: record of the migration applied to production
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

-- Canary consolidation: five empty, non-restrictive tables covering CRUD policy
-- shapes. This proves role-gated OR equivalence before any populated or MFA-
-- restricted authority is changed. Original definitions are retained for rollback.

create schema if not exists maintenance;
create table if not exists maintenance.rls_policy_consolidation_backup (
  migration_key text not null, schema_name text not null, table_name text not null,
  policy_name text not null, permissive text not null, roles name[] not null,
  command text not null, using_expression text null, check_expression text null,
  captured_at timestamptz not null default now(),
  primary key (migration_key, schema_name, table_name, policy_name)
);
revoke all on maintenance.rls_policy_consolidation_backup from public, anon, authenticated;
grant all on maintenance.rls_policy_consolidation_backup to service_role;

do $canary$
declare
  target_tables constant text[] := array[
    'provider_onboarding_steps', 'provider_program_approvals',
    'provider_compliance_artifacts', 'webinar_registrations', 'webinars'
  ];
  table_name text;
  action_name text;
  policy_row record;
  role_gate text;
  using_expression text;
  check_expression text;
  predicate text;
  statement text;
begin
  insert into maintenance.rls_policy_consolidation_backup
    (migration_key,schema_name,table_name,policy_name,permissive,roles,command,using_expression,check_expression)
  select '20260902043500',schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
  from pg_policies where schemaname='public' and tablename=any(target_tables) and permissive='PERMISSIVE'
  on conflict do nothing;

  foreach table_name in array target_tables loop
    foreach action_name in array array['SELECT','INSERT','UPDATE','DELETE'] loop
      using_expression := null;
      check_expression := null;
      for policy_row in
        select policyname,roles,cmd,qual,with_check from pg_policies
        where schemaname='public' and tablename=table_name and permissive='PERMISSIVE'
          and cmd in ('ALL',action_name) order by policyname
      loop
        if 'public'=any(policy_row.roles::text[]) then role_gate := 'true';
        else
          select string_agg(format('(select pg_has_role(current_user,%L,''member''))',role),' or ' order by role)
          into role_gate from unnest(policy_row.roles::text[]) role;
          role_gate := coalesce(role_gate,'false');
        end if;
        if action_name in ('SELECT','UPDATE','DELETE') then
          predicate := coalesce(policy_row.qual,'true');
          using_expression := concat_ws(' or ',using_expression,format('((%s) and (%s))',role_gate,predicate));
        end if;
        if action_name in ('INSERT','UPDATE') then
          predicate := coalesce(policy_row.with_check,policy_row.qual,'true');
          check_expression := concat_ws(' or ',check_expression,format('((%s) and (%s))',role_gate,predicate));
        end if;
      end loop;
      if using_expression is not null or check_expression is not null then
        statement := format('create policy %I on public.%I as permissive for %s to public',
          'canonical_access_'||lower(action_name),table_name,action_name);
        if using_expression is not null then statement := statement||format(' using (%s)',using_expression); end if;
        if check_expression is not null then statement := statement||format(' with check (%s)',check_expression); end if;
        execute format('drop policy if exists %I on public.%I','canonical_access_'||lower(action_name),table_name);
        execute statement;
      end if;
    end loop;
    for policy_row in select policyname from pg_policies
      where schemaname='public' and tablename=table_name and permissive='PERMISSIVE'
        and policyname not like 'canonical_access_%'
    loop execute format('drop policy if exists %I on public.%I',policy_row.policyname,table_name); end loop;
  end loop;
end
$canary$;
