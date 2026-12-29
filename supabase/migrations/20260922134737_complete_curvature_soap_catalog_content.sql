-- 20260922134737_complete_curvature_soap_catalog_content: record of the migration applied to production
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

update public.user_websites w
set site_config = jsonb_set(
  w.site_config,
  '{pages}',
  (
    select jsonb_agg(
      case
        when page->>'slug' = '/shop' then
          jsonb_set(
            jsonb_set(page, '{seo,description}', to_jsonb('Shop MERI-GOLD-ROUND essential oil and lavender body soap.'::text), true),
            '{sections}',
            (
              select jsonb_agg(
                case when section->>'id' = 'shop-products'
                  then jsonb_set(section, '{content,items}', coalesce(w.site_config->'products', '[]'::jsonb), true)
                  else section end
                order by section_ordinality
              )
              from jsonb_array_elements(page->'sections') with ordinality as sections(section, section_ordinality)
            ), true
          )
        when page->>'slug' = '/' then
          jsonb_set(page, '{sections}', (
            select jsonb_agg(
              case
                when section->>'id' = 'home-hero' then jsonb_set(section, '{content,text}', to_jsonb('Discover the MERI-GOLD-ROUND personal-care collection from Curvature Body Sculpting, including Multi-Zone Essential Oil and Lavender Body Soap.'::text), true)
                when section->>'id' = 'home-cta' then jsonb_set(jsonb_set(section, '{content,title}', to_jsonb('Bring MERI-GOLD-ROUND into your daily care routine.'::text), true), '{content,text}', to_jsonb('Explore the essential oil and lavender body soap, review the product details, and shop the collection.'::text), true)
                else section
              end order by section_ordinality
            )
            from jsonb_array_elements(page->'sections') with ordinality as sections(section, section_ordinality)
          ), true)
        when page->>'slug' = '/ingredients' and not coalesce(page->'sections', '[]'::jsonb) @> '[{"id":"soap-ingredients"}]'::jsonb then
          jsonb_set(page, '{sections}', coalesce(page->'sections', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('id','soap-ingredients','type','rich_text','visible',true,'content',jsonb_build_object('title','Lavender Body Soap','text','Lavender essential oil and shea butter are featured ingredients. Review the actual product package for the complete ingredient list, directions, and cautions before use.'))), true)
        else page
      end order by page_ordinality
    )
    from jsonb_array_elements(w.site_config->'pages') with ordinality as pages(page, page_ordinality)
  ), true
), updated_at = now()
where w.subdomain = 'curvature-body-sculpting-store';
