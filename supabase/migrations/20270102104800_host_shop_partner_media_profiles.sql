-- Canonical public promotional media belongs to the approved partner record.
-- public_host_shops remains a projection of verified, active, approved partners.

alter table public.partners
  add column if not exists media_gallery jsonb not null default '[]'::jsonb,
  add column if not exists video_url text,
  add column if not exists source_url text,
  add column if not exists google_maps_url text,
  add column if not exists media_verified_at timestamptz;

CREATE OR REPLACE VIEW public.public_host_shops AS
 SELECT id,
    public_slug,
    display_name,
    description,
    logo_url,
    flyer_url,
    website_url,
    website::character varying(255) AS website,
    phone::character varying(20) AS phone,
    address_line1::character varying(255) AS address_line1,
    address_line2::character varying(255) AS address_line2,
    city::character varying(100) AS city,
    state::character varying(50) AS state,
    zip::character varying(20) AS zip,
    programs,
    featured,
    display_order,
    public_profile_published_at,
    media_gallery,
    video_url,
    source_url,
    google_maps_url,
    media_verified_at
   FROM directory_private.list_public_host_shops() d(id, public_slug, display_name, description, logo_url, flyer_url, website_url, website, phone, address_line1, address_line2, city, state, zip, programs, featured, display_order, public_profile_published_at, media_gallery, video_url, source_url, google_maps_url, media_verified_at);
