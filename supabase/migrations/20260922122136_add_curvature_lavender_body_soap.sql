-- 20260922122136_add_curvature_lavender_body_soap: record of the migration applied to production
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

-- Add the verified Curvature body-soap offer to the Website Builder catalog.
-- The product facts and price come from the earlier Curvature catalog migration;
-- this connects that offer to the current composable storefront.

update public.user_websites
set site_config = jsonb_set(
      site_config,
      '{products}',
      coalesce(site_config->'products', '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object(
          'id', 'meri-gold-round-lavender-body-soap',
          'sku', 'MGR-LAV-SOAP',
          'name', 'MERI-GOLD-ROUND Lavender Body Soap',
          'badge', 'Handcrafted body care',
          'image', 'https://www.elevateforhumanity.org/images/meri-gold-round/lavender-body-soap.webp',
          'price', '8.99',
          'status', 'active',
          'imageAlt', 'MERI-GOLD-ROUND Lavender Body Soap bar and black-and-gold carton',
          'shippable', true,
          'description', 'A handcrafted lavender body soap made with lavender essential oil and shea butter for gentle cleansing.',
          'trackInventory', false
        )
      ),
      true
    ),
    updated_at = now()
where subdomain = 'curvature-body-sculpting-store'
  and not coalesce(site_config->'products', '[]'::jsonb) @> '[{"id":"meri-gold-round-lavender-body-soap"}]'::jsonb;
