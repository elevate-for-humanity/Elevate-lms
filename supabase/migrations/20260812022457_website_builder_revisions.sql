-- 20260812022457_website_builder_revisions: record of the migration applied to production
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

CREATE TABLE IF NOT EXISTS public.website_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id uuid NOT NULL REFERENCES public.user_websites(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  site_name text,
  subdomain text,
  site_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_published boolean NOT NULL DEFAULT false,
  reason text NOT NULL DEFAULT 'save',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS website_revisions_website_created_idx ON public.website_revisions (website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS website_revisions_user_idx ON public.website_revisions (user_id, created_at DESC);
ALTER TABLE public.website_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS website_revisions_owner_select ON public.website_revisions;
CREATE POLICY website_revisions_owner_select ON public.website_revisions FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS website_revisions_owner_insert ON public.website_revisions;
CREATE POLICY website_revisions_owner_insert ON public.website_revisions FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS website_revisions_owner_delete ON public.website_revisions;
CREATE POLICY website_revisions_owner_delete ON public.website_revisions FOR DELETE USING (auth.uid() = user_id);
