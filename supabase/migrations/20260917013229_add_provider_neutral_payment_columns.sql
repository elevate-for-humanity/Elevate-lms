-- 20260917013229_add_provider_neutral_payment_columns: record of the migration applied to production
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

do $$
declare
  r record;
  target_name text;
  column_type text;
begin
  for r in
    select n.nspname as schema_name, c.relname as table_name, a.attname as column_name,
           format_type(a.atttypid, a.atttypmod) as formatted_type
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid and c.relkind in ('r','p')
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and a.attnum > 0
      and not a.attisdropped
      and a.attname ilike '%stripe%'
  loop
    target_name := replace(r.column_name, 'stripe', 'provider');
    column_type := r.formatted_type;
    if not exists (
      select 1 from information_schema.columns
      where table_schema = r.schema_name
        and table_name = r.table_name
        and column_name = target_name
    ) then
      execute format('alter table %I.%I add column %I %s', r.schema_name, r.table_name, target_name, column_type);
    end if;
    execute format(
      'update %I.%I set %I = %I where %I is null and %I is not null',
      r.schema_name, r.table_name, target_name, r.column_name, target_name, r.column_name
    );
  end loop;
end $$;

insert into public.platform_settings (key, value)
values ('billing_provider', 'quickbooks'), ('payment_processor', 'paypal')
on conflict (key) do update set value = excluded.value;
