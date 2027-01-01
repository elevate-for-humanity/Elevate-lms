-- Invicta media metering receipt (Dec 27, 2026).
--
-- Owner ruling Dec 27, 2026: "Charge credits past 20 images a day."
-- The first 20 images per customer per day ride the plan/trial; image
-- 21+ is charged INVICTA_CREDIT_COSTS.media_image credits through the
-- existing consume_app_credits ledger path (lib/invicta/media.ts).
-- This column is the charge's receipt on the creation itself: how
-- many credits that image cost (0 while inside the included
-- allowance). The ledger row in user_app_credit_ledger remains the
-- balance truth; this column is the per-item record the Library
-- shows next to the creation.

alter table public.invicta_media_items
  add column if not exists credits_charged integer not null default 0;

comment on column public.invicta_media_items.credits_charged is
  'Credits debited for this creation through consume_app_credits (0 = inside the daily included allowance of 20, or an unmetered admin creation). Written by lib/invicta/media.ts at creation time, only on a successful generation.';
