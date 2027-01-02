-- 20260803031602_create_host_shop_match_requests: record of the migration applied to production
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

-- Host Shop Match Requests
-- Enables self-service matching between apprentices and host shops

CREATE TABLE IF NOT EXISTS host_shop_match_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  apprentice_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  apprentice_name TEXT,
  apprentice_email TEXT,
  apprentice_phone TEXT,
  host_shop_id UUID NOT NULL REFERENCES host_shops(id) ON DELETE CASCADE,
  program_slug TEXT NOT NULL DEFAULT 'barber-apprenticeship',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','approved','declined','withdrawn','expired','placed'
  )),
  message TEXT,
  apprentice_notes TEXT,
  shop_notes TEXT,
  responded_at TIMESTAMPTZ,
  responded_by UUID REFERENCES profiles(id),
  placement_id UUID REFERENCES apprentice_placements(id),
  expires_at TIMESTAMPTZ DEFAULT (now() + INTERVAL '30 days'),
  admin_override BOOLEAN DEFAULT FALSE,
  admin_notes TEXT,
  notified_shop_at TIMESTAMPTZ,
  notified_apprentice_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_match_requests_apprentice ON host_shop_match_requests(apprentice_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_match_requests_shop ON host_shop_match_requests(host_shop_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_match_requests_status ON host_shop_match_requests(status) WHERE deleted_at IS NULL;

ALTER TABLE host_shop_match_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Apprentices can view own requests" ON host_shop_match_requests FOR SELECT USING (auth.uid() = apprentice_id);
CREATE POLICY "Shop owners can view requests for their shop" ON host_shop_match_requests FOR SELECT USING (
    EXISTS (SELECT 1 FROM host_shops h WHERE h.id = host_shop_id AND h.owner_id = auth.uid()) OR auth.uid() = apprentice_id
);
CREATE POLICY "Apprentices can create match requests" ON host_shop_match_requests FOR INSERT WITH CHECK (auth.uid() = apprentice_id);
CREATE POLICY "Shop owners can update requests for their shop" ON host_shop_match_requests FOR UPDATE USING (
    EXISTS (SELECT 1 FROM host_shops h WHERE h.id = host_shop_id AND h.owner_id = auth.uid())
);
CREATE POLICY "Admins can do everything" ON host_shop_match_requests FOR ALL USING (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('admin','super_admin','staff'))
);

CREATE OR REPLACE FUNCTION update_updated_at() RETURNS TRIGGER AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER match_requests_updated_at BEFORE UPDATE ON host_shop_match_requests FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS zip_code TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS website TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS services TEXT[];
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS specializations TEXT[];
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS years_experience INTEGER;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS mentor_count INTEGER DEFAULT 1;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS is_accepting_apprentices BOOLEAN DEFAULT TRUE;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS max_apprentices INTEGER DEFAULT 2;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS current_apprentice_count INTEGER DEFAULT 0;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS availability_notes TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS active_days TEXT[];
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS open_time TIME;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS close_time TIME;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS owner_name TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS owner_phone TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS owner_email TEXT;
ALTER TABLE host_shops ADD COLUMN IF NOT EXISTS shop_status TEXT DEFAULT 'active';

ALTER TABLE apprentice_placements ADD COLUMN IF NOT EXISTS match_request_id UUID REFERENCES host_shop_match_requests(id);
