-- Store promo codes on cart orders: record the applied promo code and the
-- discount it granted on the order row itself, so the amount due
-- (total_cents, net of discount) can always be reconciled against the
-- item snapshot (gross) minus discount_cents, and the finalize paths can
-- bookkeep the redemption exactly once at the pending -> paid boundary.
alter table public.store_orders
  add column if not exists coupon_code text,
  add column if not exists discount_cents integer not null default 0;
