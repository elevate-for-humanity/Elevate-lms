-- 20261007213304_add_missing_public_foreign_key_indexes_20261007: record of the migration applied to production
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

DO $do$ DECLARE r record; n integer:=0; BEGIN FOR r IN SELECT c.oid relid,c.relname tbl,k.conname, string_agg(format('%I',a.attname),', ' ORDER BY z.ord) col_sql, k.conkey FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace JOIN LATERAL unnest(k.conkey) WITH ORDINALITY z(attnum,ord) ON true JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=z.attnum WHERE ns.nspname='public' AND k.contype='f' GROUP BY c.oid,c.relname,k.conname,k.conkey ORDER BY pg_relation_size(c.oid) ASC,k.conname LOOP IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=r.relid AND i.indisvalid AND (i.indkey::smallint[])[0:cardinality(r.conkey)-1]=r.conkey) THEN EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (%s)',left('idx_fk_'||r.tbl||'_'||substr(md5(r.conname),1,10),63),r.tbl,r.col_sql); n:=n+1; END IF; END LOOP; RAISE NOTICE 'Created % indexes',n; END $do$;
