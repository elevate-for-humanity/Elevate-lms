-- Activate the Prestige Elevation Cosmetology Course store product (2026-12-29)
--
-- The $275-per-student course page
-- (apps/marketing/app/store/courses/prestige-elevation-cosmetology)
-- rendered no buy control at all: its only purchase action was a
-- 'Request cohort invoice' mailto link — a dead end the owner ordered
-- replaced with a real purchase path (Dec 29, 2026).
--
-- The fix follows the EPA 608 bundle pattern of
-- 20261213090000_activate_epa608_store_bundle.sql exactly: the product
-- page shows its buy link only when the products row is active at
-- exactly $275.00, and checkout runs through the store's existing
-- PayPal cart flow, which records a store_orders row and grants a
-- user_entitlements row on verified payment — the same record every
-- other priced store product produces.
--
-- This migration therefore makes the catalog state a tracked, applied
-- part of the schema instead of an absent row: it inserts the real
-- product if absent and activates it at its real price.
--
-- The type is 'digital_workbook' — the one-time digital shape the cart
-- purchasability gate accepts (lib/store/cart-product.ts). The types
-- 'license', 'course', 'program', and 'addon' are routed to
-- request/contact paths by dedicatedPurchasePath in
-- lib/store/assisted-purchase.ts and would dead-end the cart again;
-- the price stays exactly $275 per student.
--
-- Idempotent: safe to re-run; never touches any other product.

insert into public.products (id,name,slug,description,short_description,price,price_cents,type,category,image_url,is_active,is_featured,billing_type,requires_shipping,track_inventory,currency,features,tags,catalog_group) values ('332d6f82-568d-4ba3-9a96-f5db76c75f02','Prestige Elevation Cosmetology Course','prestige-elevation-cosmetology','40 video lessons, lesson assessments and a matching 40-section digital workbook for one student, delivered through the Elevate LMS after payment is verified. One named learner per seat; practical training, shop supervision, required training hours, and licensing examinations are separate.','40-lesson cosmetology course + workbook · per student',275,27500,'digital_workbook','education','/images/courses/prestige-cosmetology.webp',true,false,'one_time',false,false,'usd',array['40 video lessons','Lesson assessments','40 workbook sections','Individual progress tracking in the Elevate LMS'],array['cosmetology','prestige','course','workbook','organization'],'store')
on conflict (slug) do update set
  is_active = true,
  price = 275,
  price_cents = 27500,
  billing_type = 'one_time'
where public.products.slug = 'prestige-elevation-cosmetology';
