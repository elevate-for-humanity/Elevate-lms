-- 20260902212212_harden_public_host_shop_directory_boundary: record of the migration applied to production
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

alter view public.public_host_shops set (security_invoker = false);
revoke select (
  id, public_slug, dba, shop_name, name, description, logo_url, flyer_url,
  website_url, website, phone, address_line1, address_line2, city, state, zip,
  programs, featured, display_order, public_profile_published_at, media_gallery,
  video_url, source_url, google_maps_url, media_verified_at,
  approval_status, status, is_active
) on public.partners from anon, authenticated;
revoke select (
  partner_id, shop_id, status, portal_access_enabled, directory_listing
) on public.host_shop_partnerships from anon, authenticated;
revoke select (id, partner_id, active) on public.shops from anon, authenticated;
grant select on public.public_host_shops to anon, authenticated;
