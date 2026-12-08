-- Dec 7, 2026 (platform sweep, workforce portal): there was NO workforce
-- partner record anywhere in the system — no EmployIndy, no WorkOne Indy
-- among the employer records, no partner membership, and workforce_referrals
-- carried only a free-text agency_name. A partner therefore had no scoped
-- entry into the Workforce portal at all.
--
-- This migration adds the partner record + membership the portal scopes by,
-- links referrals to it (with an agency_name backfill for existing rows),
-- and seeds the WorkOne Indy partner. It does not invent referrals: the
-- referral table stays exactly as populated as it was; the portal shows an
-- honest empty state until real referrals are recorded.

CREATE TABLE IF NOT EXISTS public.workforce_partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  -- Every agency_name spelling that should resolve to this partner
  -- (referrals predate the FK; matching is case-insensitive at read time).
  agency_names text[] NOT NULL DEFAULT '{}',
  contact_name text,
  contact_email text,
  contact_phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workforce_partner_users (
  partner_id uuid NOT NULL REFERENCES public.workforce_partners(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'partner' CHECK (role IN ('partner', 'partner_admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, user_id)
);

ALTER TABLE public.workforce_referrals
  ADD COLUMN IF NOT EXISTS workforce_partner_id uuid
    REFERENCES public.workforce_partners(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS workforce_referrals_partner_idx
  ON public.workforce_referrals (workforce_partner_id);
CREATE INDEX IF NOT EXISTS workforce_partner_users_user_idx
  ON public.workforce_partner_users (user_id);

-- Service-role access only (the portal reads through requireAdminClient and
-- scopes in code); no anon/authenticated policies are granted.
ALTER TABLE public.workforce_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workforce_partner_users ENABLE ROW LEVEL SECURITY;

-- Seed the WorkOne Indy partner (Region 12). agency_names covers the
-- spellings the seeded partners-directory rows and referral records use.
INSERT INTO public.workforce_partners (name, agency_names)
SELECT 'WorkOne Indy', ARRAY['WorkOne Indy', 'WorkOne Indianapolis', 'Marion County WorkOne', 'EmployIndy']
WHERE NOT EXISTS (
  SELECT 1 FROM public.workforce_partners WHERE name = 'WorkOne Indy'
);

-- Backfill: link existing referrals to a partner when the free-text
-- agency_name matches one of the partner's known spellings.
UPDATE public.workforce_referrals r
SET workforce_partner_id = p.id
FROM public.workforce_partners p
WHERE r.workforce_partner_id IS NULL
  AND EXISTS (
    SELECT 1 FROM unnest(p.agency_names) AS known
    WHERE lower(trim(known)) = lower(trim(r.agency_name))
  );
