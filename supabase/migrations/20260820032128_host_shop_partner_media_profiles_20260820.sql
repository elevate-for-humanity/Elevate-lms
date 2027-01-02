-- 20260820032128_host_shop_partner_media_profiles_20260820: record of the migration applied to production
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

alter table public.partners
  add column if not exists media_gallery jsonb not null default '[]'::jsonb,
  add column if not exists video_url text,
  add column if not exists source_url text,
  add column if not exists google_maps_url text,
  add column if not exists media_verified_at timestamptz;

create or replace view public.public_host_shops as
select
  id,
  public_slug,
  coalesce(dba, shop_name::varchar, name) as display_name,
  description,
  logo_url,
  flyer_url,
  website_url,
  website,
  phone,
  address_line1,
  address_line2,
  city,
  state,
  zip,
  programs,
  featured,
  display_order,
  public_profile_published_at,
  media_gallery,
  video_url,
  source_url,
  google_maps_url,
  media_verified_at
from public.partners
where approval_status = 'approved'
  and status::text = 'active'
  and coalesce(is_active, true) = true
  and verification_status = 'verified'
  and public_slug is not null;

comment on column public.partners.media_gallery is 'Partner-controlled promotional image URLs approved for public Host Shop profiles.';
comment on column public.partners.video_url is 'Partner-controlled promotional video URL when available.';
comment on column public.partners.source_url is 'Primary public source used to verify public profile details.';
comment on column public.partners.google_maps_url is 'Public Google Maps/business-profile or directions URL.';
comment on column public.partners.media_verified_at is 'Last review time for promotional media and source URLs.';
