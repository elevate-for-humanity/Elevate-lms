-- 20260809114120_website_domains: record of the migration applied to production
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

-- Website custom domains (Domainee integration).
-- Tracks a customer's connected/purchased domain per user_websites site.
CREATE TABLE IF NOT EXISTS public.website_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id uuid NOT NULL REFERENCES public.user_websites(id) ON DELETE CASCADE,
  user_id uuid,
  organization_id uuid,
  hostname text NOT NULL,
  domainee_domain_id text,
  domainee_purchase_id text,
  mode text NOT NULL DEFAULT 'connect',
  status text NOT NULL DEFAULT 'pending',
  origin_url text,
  dns_records jsonb DEFAULT '[]'::jsonb,
  verification_token text,
  monitor_status text,
  points_to_edge boolean DEFAULT false,
  customer_reference text,
  auto_renew boolean DEFAULT false,
  error text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS website_domains_website_id_idx
  ON public.website_domains (website_id);
CREATE INDEX IF NOT EXISTS website_domains_user_id_idx
  ON public.website_domains (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS website_domains_domainee_domain_id_unique
  ON public.website_domains (domainee_domain_id)
  WHERE domainee_domain_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS website_domains_hostname_website_unique
  ON public.website_domains (lower(hostname), website_id)
  WHERE status <> 'deleted';

ALTER TABLE public.website_domains ENABLE ROW LEVEL SECURITY;

CREATE POLICY website_domains_owner_select ON public.website_domains
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY website_domains_owner_insert ON public.website_domains
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY website_domains_owner_update ON public.website_domains
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY website_domains_owner_delete ON public.website_domains
  FOR DELETE USING (auth.uid() = user_id);
