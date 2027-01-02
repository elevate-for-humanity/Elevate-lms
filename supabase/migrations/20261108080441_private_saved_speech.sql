-- 20261108080441_private_saved_speech: record of the migration applied to production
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

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('speech-cache','speech-cache',false,8388608,array['audio/mpeg']) on conflict(id) do nothing; do $$ begin if not exists(select 1 from storage.buckets where id='speech-cache' and public=false and file_size_limit=8388608 and allowed_mime_types=array['audio/mpeg']) then raise exception 'SPEECH_CACHE_BUCKET_CONFIGURATION_MISMATCH'; end if; end $$;
