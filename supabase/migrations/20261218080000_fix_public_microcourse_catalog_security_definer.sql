-- 20261218080000_fix_public_microcourse_catalog_security_definer.sql
--
-- Purpose: restore the /microcourses catalog.
--
-- Root cause: public.get_public_microcourse_catalog() was rebuilt as
-- SECURITY INVOKER while its body still delegates to
-- private.get_public_microcourse_catalog(). anon and authenticated have no
-- USAGE on schema private, so every catalog call fails with
-- "permission denied for schema private" and the page renders
-- "The catalog could not be loaded. No placeholder courses are being shown."
--
-- This migration:
--   1. Restores SECURITY DEFINER on the public wrapper (owner postgres, which
--      has USAGE on schema private), matching the original design.
--   2. Grants column-level SELECT on public.microcourses and
--      public.microcourse_providers to anon + authenticated so the page's
--      direct-read fallback works as its comment claims. Row visibility stays
--      governed by the existing RLS policies ("public reads active
--      microcourses", "public reads active microcourse providers"): only
--      active courses from active providers are readable. Cost, markup,
--      Stripe and metadata columns are NOT granted.
--
-- Safe to re-run: every statement is idempotent.

ALTER FUNCTION public.get_public_microcourse_catalog() SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.get_public_microcourse_catalog() TO anon, authenticated;

GRANT SELECT (
  id,
  provider_id,
  slug,
  title,
  description,
  category,
  duration_hours,
  is_free,
  provider_enrollment_url,
  retail_price_cents,
  currency,
  status
) ON public.microcourses TO anon, authenticated;

GRANT SELECT (
  id,
  display_name,
  active
) ON public.microcourse_providers TO anon, authenticated;
