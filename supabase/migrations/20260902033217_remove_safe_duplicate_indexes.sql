-- 20260902033217_remove_safe_duplicate_indexes: record of the migration applied to production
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

-- Remove only structurally identical, non-constraint indexes. The survivor is
-- selected by constraint ownership first, then live scan count and size. Unique,
-- primary, exclusion, and constraint-backed indexes are never dropped.

do $remove_duplicate_indexes$
declare
  duplicate_index record;
begin
  for duplicate_index in
    with index_inventory as (
      select
        namespace.nspname as schema_name,
        table_row.oid as table_oid,
        index_row.relname as index_name,
        index_row.oid as index_oid,
        index_definition.indisunique,
        index_definition.indisprimary,
        index_definition.indisexclusion,
        index_definition.indkey::text as indexed_columns,
        index_definition.indclass::text as operator_classes,
        index_definition.indcollation::text as collations,
        index_definition.indoption::text as options,
        coalesce(pg_get_expr(index_definition.indexprs, index_definition.indrelid), '') as expressions,
        coalesce(pg_get_expr(index_definition.indpred, index_definition.indrelid), '') as predicate,
        constraint_row.oid is not null as backs_constraint,
        coalesce(index_stats.idx_scan, 0) as scan_count,
        pg_relation_size(index_row.oid) as bytes
      from pg_index index_definition
      join pg_class index_row on index_row.oid = index_definition.indexrelid
      join pg_class table_row on table_row.oid = index_definition.indrelid
      join pg_namespace namespace on namespace.oid = table_row.relnamespace
      left join pg_constraint constraint_row on constraint_row.conindid = index_row.oid
      left join pg_stat_user_indexes index_stats on index_stats.indexrelid = index_row.oid
      where namespace.nspname not in ('pg_catalog', 'information_schema')
        and index_definition.indisvalid
        and index_definition.indisready
    ), ranked as (
      select *,
        count(*) over duplicate_contract as duplicate_count,
        row_number() over (
          duplicate_contract
          order by backs_constraint desc, scan_count desc, bytes desc, index_name
        ) as keep_rank
      from index_inventory
      window duplicate_contract as (
        partition by table_oid, indisunique, indisprimary, indisexclusion,
          indexed_columns, operator_classes, collations, options, expressions, predicate
      )
    )
    select schema_name, index_name
    from ranked
    where duplicate_count > 1
      and keep_rank > 1
      and not backs_constraint
    order by schema_name, index_name
  loop
    execute format('drop index if exists %I.%I', duplicate_index.schema_name, duplicate_index.index_name);
  end loop;
end
$remove_duplicate_indexes$;
