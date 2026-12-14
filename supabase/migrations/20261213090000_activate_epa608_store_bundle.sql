-- Activate the EPA 608 Refrigeration store bundle (2026-12-13)
--
-- The $182 EPA 608 Refrigeration Types I, II & III course + workbook bundle
-- rendered no buy control in the store: its product page
-- (apps/marketing/app/store/courses/epa-608-refrigeration) only shows the
-- buy link when the products row is active at exactly $182.00, and the only
-- seed for that row — scripts/curriculum/seed-hvac-store-bundle.sql, a
-- standalone script that was never a migration — inserted it with
-- is_active = false ("Keep checkout inactive until QuickBooks authorization
-- and payment acceptance are verified").
--
-- That verification gate has since been satisfied by the live store paths:
-- one-time products check out through the QuickBooks invoice flow and the
-- PayPal cart flow, and paid-order fulfillment for this exact bundle is
-- already implemented (20261206054805_complete_paid_store_order.sql keys
-- delivery on this slug). This migration therefore makes the catalog state
-- a tracked, applied part of the schema instead of an unrun script: it
-- inserts the real product if absent and activates it at its real price.
--
-- Idempotent: safe to re-run; never touches any other product.

insert into public.products (id,name,slug,description,short_description,price,price_cents,type,category,image_url,is_active,is_featured,billing_type,license_type,seat_limit,requires_shipping,track_inventory,currency,features,tags,catalog_group) values ('b42450f3-c557-5d6e-98c9-921fba2afbec','EPA 608 Refrigeration — Types I, II & III: Course + Workbook','hvac-epa608-guided-practice-workbook','17 narrated lessons, a PARIS-guided illustrated workbook with 51 activities, interactive systems and four 25-question practice tests. Online study for one learner. Official EPA exam, certification fees, tools and supervised hands-on training are separate.','Online course + illustrated workbook',182,18200,'digital_workbook','certification-prep','/images/courses/epa608-course-20261102.webp',true,true,'one_time','single',1,false,false,'usd',array['17 narrated lessons','17 illustrated chapters and 51 activities','PARIS workbook guidance','Interactive system exercises','100 original practice questions'],array['hvac','epa-608','refrigeration','workbook','online-study'],'store')
on conflict (slug) do update set
  is_active = true,
  price = 182,
  price_cents = 18200,
  billing_type = 'one_time'
where public.products.slug = 'hvac-epa608-guided-practice-workbook';
