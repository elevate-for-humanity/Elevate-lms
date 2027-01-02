-- 20260902065555_consolidate_empty_noncritical_rls_batch_02: record of the migration applied to production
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


do $batch$
declare
 target_tables constant text[]:=array['assessments','certification_types','clinical_sites','content_items','course_accreditation_metadata','course_categories','creator_courses'];
 table_name text; action_name text; p record; gate text; u text; c text; predicate text; stmt text;
begin
 insert into maintenance.rls_policy_consolidation_backup
 (migration_key,schema_name,table_name,policy_name,permissive,roles,command,using_expression,check_expression)
 select '20260902053000',schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
 from pg_policies where schemaname='public' and tablename=any(target_tables) and permissive='PERMISSIVE'
 on conflict do nothing;
 foreach table_name in array target_tables loop
  if exists(select 1 from pg_policies where schemaname='public' and tablename=table_name and permissive='RESTRICTIVE')
     or (select coalesce(reltuples,0) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=table_name)<>0
  then raise exception 'Table % is outside empty non-restrictive batch',table_name; end if;
  foreach action_name in array array['SELECT','INSERT','UPDATE','DELETE'] loop
   u:=null;c:=null;
   for p in select policyname,roles,cmd,qual,with_check from pg_policies
    where schemaname='public' and tablename=table_name and permissive='PERMISSIVE'
      and cmd in('ALL',action_name) order by policyname
   loop
    if 'public'=any(p.roles::text[]) then gate:='true';
    else select string_agg(format('(select pg_has_role(current_user,%L,''member''))',r),' or ' order by r)
         into gate from unnest(p.roles::text[])r; gate:=coalesce(gate,'false'); end if;
    if action_name in('SELECT','UPDATE','DELETE') then predicate:=coalesce(p.qual,'true');u:=concat_ws(' or ',u,format('((%s) and (%s))',gate,predicate));end if;
    if action_name in('INSERT','UPDATE') then predicate:=coalesce(p.with_check,p.qual,'true');c:=concat_ws(' or ',c,format('((%s) and (%s))',gate,predicate));end if;
   end loop;
   if u is not null or c is not null then
    stmt:=format('create policy %I on public.%I as permissive for %s to public','canonical_access_'||lower(action_name),table_name,action_name);
    if u is not null then stmt:=stmt||format(' using (%s)',u);end if;
    if c is not null then stmt:=stmt||format(' with check (%s)',c);end if;
    execute format('drop policy if exists %I on public.%I','canonical_access_'||lower(action_name),table_name);
    execute stmt;
   end if;
  end loop;
  for p in select policyname from pg_policies where schemaname='public' and tablename=table_name and permissive='PERMISSIVE' and policyname not like 'canonical_access_%'
  loop execute format('drop policy if exists %I on public.%I',p.policyname,table_name);end loop;
 end loop;
end $batch$;
