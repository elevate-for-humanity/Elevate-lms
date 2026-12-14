-- Dec 13, 2026: paid microcourse activation no longer requires Stripe IDs.
--
-- The original marketplace constraint (20260906160000) required every active
-- paid microcourse to carry a Stripe product and price ID. The marketplace
-- checkout is QuickBooks invoice + billing fulfillment
-- (apps/marketing/app/api/microcourses/checkout/route.ts uses
-- createQuickBooksBillingProvider; lib/billing/fulfillment.ts fulfills from
-- microcourse_order_items snapshots), and the Stripe account the constraint
-- assumed was closed Sep 10, 2026. As written, the constraint made the
-- canonical QuickBooks flow unable to activate any paid course without
-- fabricating Stripe identifiers.
--
-- Activation now requires the thing the price actually derives from: a real
-- provider cost. retail_price_cents is generated from provider_cost_cents
-- with the enforced 50% markup (markup_bps = 5000 check, unchanged), and the
-- is_free = (provider_cost_cents = 0) check (unchanged) already forbids a
-- paid row with zero cost. This migration only removes the Stripe-ID gate.

do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.microcourses'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%stripe_product_id%'
  loop
    execute format('alter table public.microcourses drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.microcourses
  add constraint microcourses_active_paid_requires_cost
  check (status <> 'active' or is_free or provider_cost_cents > 0);
