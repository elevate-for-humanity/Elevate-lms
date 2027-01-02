-- 20261007213332_revert_overbroad_fk_indexes_before_targeted_fix_20261007: record of the migration applied to production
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

DO $do$ DECLARE r record; BEGIN FOR r IN SELECT idx.relname name FROM pg_constraint fk JOIN pg_class tbl ON tbl.oid=fk.conrelid JOIN pg_namespace ns ON ns.oid=tbl.relnamespace JOIN pg_class idx ON idx.relname=left('idx_fk_'||tbl.relname||'_'||substr(md5(fk.conname),1,10),63) AND idx.relnamespace=ns.oid WHERE ns.nspname='public' AND fk.contype='f' LOOP EXECUTE format('DROP INDEX IF EXISTS public.%I',r.name); END LOOP; END $do$;
