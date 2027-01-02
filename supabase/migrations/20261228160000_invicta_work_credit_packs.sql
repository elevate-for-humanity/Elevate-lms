-- Invicta WORK-credit packs (owner rulings, Dec 28, 2026, 10:07–10:09 ET).
--
-- Work credits are the Browser's own purse (wallet app_slug
-- 'invicta-work', lib/invicta/credits.ts): they are spent only when the
-- Browser goes outside the app and works for the customer, at a flat
-- 5 work credits per Browser job. Until now the purse had no purchasable
-- source — the trial's 5 and the Pro/Business weekly refill were the
-- only ways in — so the zero-work-credit buy prompt
-- (INVICTA_WORK_CREDITS_BUY_CTA, lib/invicta/credit-policy.ts) pointed
-- at a shelf with nothing on it. These three products are that shelf.
--
-- HER PRICES (premium — she picked them): 25 work credits / $50,
-- 100 / $200, 250 / $500. That is $2 per work credit, so one Browser
-- job costs the customer $10 at the standard price. The REGULAR packs
-- (invicta-credits-25/100/250 at $25/$100/$250) are untouched.
--
-- THE AUTOPAY DEAL (her ruling, same message): "If they set up
-- automatic drafts then they should get a deal on the packs." A
-- customer with automatic drafts active buys work-credit packs at
-- HALF the premium price — 25/$25, 100/$100, 250/$250. The half price
-- rides on the product row as metadata.autopay_price_cents and is
-- applied automatically at cart checkout when the deal is active
-- (lib/invicta/work-packs.ts); both prices are stated openly on the
-- store surface — no code, no hidden condition.
--
-- Fulfillment: metadata.kind = 'credit_pack' with metadata.purse =
-- 'work', so fulfillInvictaStoreOrderItems grants through
-- grantInvictaWorkCredits (operation 'work_credit_pack_purchase') —
-- the WORK purse only, never the regular purse. The cart re-prices
-- from this table at checkout, so this seed is the price source.

INSERT INTO public.products (
  slug, name, description, short_description, price, price_cents, type,
  category, billing_type, recurring_interval, currency, is_active,
  track_inventory, requires_shipping, requires_approval, sort_order, metadata
) VALUES
  (
    'invicta-work-credits-25', 'Invicta Work Credits — 25',
    '25 Invicta work credits for the Browser, added to your work credit purse. The Browser spends 5 work credits per job when it goes outside the app and works for you. $50 — or $25 with automatic drafts on (an active Invicta subscription or automatic billing): the lower price is applied automatically at checkout. Work credits never expire while your account is open.',
    '25 Invicta work credits — $50, or $25 with automatic drafts', 50, 5000, 'digital',
    'invicta-work-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 30,
    '{"app_slug": "invicta", "kind": "credit_pack", "purse": "work", "credits": 25, "autopay_price_cents": 2500}'::jsonb
  ),
  (
    'invicta-work-credits-100', 'Invicta Work Credits — 100',
    '100 Invicta work credits for the Browser, added to your work credit purse. The Browser spends 5 work credits per job when it goes outside the app and works for you. $200 — or $100 with automatic drafts on (an active Invicta subscription or automatic billing): the lower price is applied automatically at checkout. Work credits never expire while your account is open.',
    '100 Invicta work credits — $200, or $100 with automatic drafts', 200, 20000, 'digital',
    'invicta-work-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 31,
    '{"app_slug": "invicta", "kind": "credit_pack", "purse": "work", "credits": 100, "autopay_price_cents": 10000}'::jsonb
  ),
  (
    'invicta-work-credits-250', 'Invicta Work Credits — 250',
    '250 Invicta work credits for the Browser, added to your work credit purse. The Browser spends 5 work credits per job when it goes outside the app and works for you. $500 — or $250 with automatic drafts on (an active Invicta subscription or automatic billing): the lower price is applied automatically at checkout. Work credits never expire while your account is open.',
    '250 Invicta work credits — $500, or $250 with automatic drafts', 250, 50000, 'digital',
    'invicta-work-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 32,
    '{"app_slug": "invicta", "kind": "credit_pack", "purse": "work", "credits": 250, "autopay_price_cents": 25000}'::jsonb
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  short_description = EXCLUDED.short_description,
  price = EXCLUDED.price,
  price_cents = EXCLUDED.price_cents,
  type = EXCLUDED.type,
  category = EXCLUDED.category,
  billing_type = EXCLUDED.billing_type,
  recurring_interval = EXCLUDED.recurring_interval,
  currency = EXCLUDED.currency,
  is_active = true,
  metadata = EXCLUDED.metadata,
  sort_order = EXCLUDED.sort_order;
