-- Contacts book for published Website Builder tenant sites.
-- Deliberately separate from tenant_site_leads: an inquiry is a message with
-- a work status; a contact is an address-book entry. An inquiry can be
-- promoted into a contact (origin 'website'), a contact can be added by hand
-- (origin 'manual'), or brought in through the owner's CSV import
-- (origin 'import'). Rows are strictly website-scoped: every read and write
-- goes through server-side service-role API routes gated by
-- canManageHostedWebsite for that one website, exactly like
-- tenant_site_leads / tenant_site_events.
CREATE TABLE IF NOT EXISTS public.tenant_site_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id uuid NOT NULL REFERENCES public.user_websites(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text,
  phone text,
  company text,
  notes text,
  origin text NOT NULL DEFAULT 'manual'
    CHECK (origin IN ('website', 'import', 'manual')),
  origin_detail text,
  source_lead_id uuid REFERENCES public.tenant_site_leads(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenant_site_contacts_website_created_idx
  ON public.tenant_site_contacts (website_id, created_at DESC);

-- One contact per email address per website. Emails are stored lowercased by
-- the API routes; the expression index enforces the same rule at the data
-- layer regardless of the writer.
CREATE UNIQUE INDEX IF NOT EXISTS tenant_site_contacts_website_email_uidx
  ON public.tenant_site_contacts (website_id, lower(email))
  WHERE email IS NOT NULL;

ALTER TABLE public.tenant_site_contacts ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies: all access is performed only through
-- server-side service-role API routes after the canManageHostedWebsite
-- owner check for the row's website. The tenant boundary is enforced in
-- those routes (every query is scoped to the checked website id).
