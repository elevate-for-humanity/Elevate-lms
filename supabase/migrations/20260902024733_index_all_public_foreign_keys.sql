-- 20260902024733_index_all_public_foreign_keys: record of the migration applied to production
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

-- Every public foreign key needs a covering index so deletes, joins, tenant
-- scoping, and cascading relationship checks do not degrade as data grows.
-- Names are deterministic and bounded to PostgreSQL's identifier limit.

do $index_foreign_keys$
declare
  foreign_key record;
  index_name text;
begin
  for foreign_key in
    select
      relation.oid as table_oid,
      relation.relname as table_name,
      constraint_row.conname as constraint_name,
      constraint_row.conkey,
      string_agg(quote_ident(attribute.attname), ', ' order by key_column.ordinality) as column_list
    from pg_constraint constraint_row
    join pg_class relation on relation.oid = constraint_row.conrelid
    join pg_namespace namespace on namespace.oid = relation.relnamespace
    cross join lateral unnest(constraint_row.conkey)
      with ordinality as key_column(attribute_number, ordinality)
    join pg_attribute attribute
      on attribute.attrelid = relation.oid
     and attribute.attnum = key_column.attribute_number
    where constraint_row.contype = 'f'
      and namespace.nspname = 'public'
      and not exists (
        select 1
        from pg_index existing_index
        where existing_index.indrelid = relation.oid
          and existing_index.indisvalid
          and (existing_index.indkey::smallint[])[0:cardinality(constraint_row.conkey) - 1]
            = constraint_row.conkey
      )
    group by relation.oid, relation.relname, constraint_row.oid,
      constraint_row.conname, constraint_row.conkey
    order by pg_total_relation_size(relation.oid), relation.relname, constraint_row.conname
  loop
    index_name := 'idx_fk_' || left(foreign_key.table_name, 35) || '_' ||
      left(md5(foreign_key.constraint_name), 12);

    execute format(
      'create index if not exists %I on public.%I (%s)',
      index_name,
      foreign_key.table_name,
      foreign_key.column_list
    );
  end loop;
end
$index_foreign_keys$;
