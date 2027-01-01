-- 20260808180156_remove_legacy_forum_rls_bypasses: record of the migration applied to production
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

DROP POLICY IF EXISTS public_view ON public.forum_topics;
DROP POLICY IF EXISTS users_create ON public.forum_topics;
DROP POLICY IF EXISTS public_view ON public.forum_replies;
DROP POLICY IF EXISTS users_create ON public.forum_replies;
DROP POLICY IF EXISTS users_own ON public.forum_upvotes;
REVOKE ALL ON public.forum_topics FROM anon;
REVOKE ALL ON public.forum_replies FROM anon;
REVOKE ALL ON public.forum_upvotes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.forum_topics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.forum_replies TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.forum_upvotes TO authenticated;
