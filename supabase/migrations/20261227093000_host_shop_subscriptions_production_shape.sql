-- host_shop_subscriptions: record the PRODUCTION definition of the table.
--
-- Why this file exists (full-platform compatibility sweep, Dec 27, 2026):
-- repo migration 20260810000006 describes a different table than the one
-- production runs — plan_id UUID REFERENCES plans, billing_cycle, ends_at,
-- current_period_start/end, stripe ids. Production's actual table
-- (verified against information_schema on 2026-12-27) carries the plan as
-- a text value on the row itself and has none of those columns. Code
-- written to the 20260810000006 shape (lib/subscriptions/feature-access.ts
-- selected plan_id/billing_cycle/ends_at/current_period_end and embedded
-- plans) failed against production on every call. The code has been
-- aligned to the production shape below; this file makes the repo record
-- that shape as the contract so the two stop disagreeing.
--
-- This statement is a no-op on any database that already matches
-- production (CREATE TABLE IF NOT EXISTS). It does not alter the live
-- table, its rows, or any data.

CREATE TABLE IF NOT EXISTS public.host_shop_subscriptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_shop_id UUID,
  plan        TEXT,
  status      TEXT,
  owner_id    UUID,
  tenant_id   UUID,
  started_at  TIMESTAMPTZ,
  expires_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT now()
);
