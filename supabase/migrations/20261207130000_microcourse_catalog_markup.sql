-- Dec 7, 2026 (addendum C): the public microcourse catalog must list each
-- third-party course's selling price WITH Elevate's markup. The split
-- already exists in the data (provider_cost_cents + markup_bps = 5000, i.e.
-- a 50% markup; retail_price_cents is generated from them) but the public
-- RPC exposed only the retail price. Expose the split so the listing can
-- show it. Changing the RETURNS TABLE shape requires dropping the function
-- first.

drop function if exists public.get_public_microcourse_catalog();

create or replace function public.get_public_microcourse_catalog()
returns table (
  id uuid,
  slug text,
  title text,
  description text,
  category text,
  duration_hours numeric,
  is_free boolean,
  provider_enrollment_url text,
  provider_cost_cents integer,
  markup_cents integer,
  retail_price_cents integer,
  currency text,
  provider_display_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    m.id,
    m.slug,
    m.title,
    m.description,
    m.category,
    m.duration_hours,
    m.is_free,
    m.provider_enrollment_url,
    m.provider_cost_cents,
    (m.retail_price_cents - m.provider_cost_cents) as markup_cents,
    m.retail_price_cents,
    m.currency,
    p.display_name
  from public.microcourses m
  join public.microcourse_providers p on p.id = m.provider_id
  where m.status = 'active'
    and p.active
  order by m.category, m.title
$$;

revoke all on function public.get_public_microcourse_catalog() from public;
grant execute on function public.get_public_microcourse_catalog() to anon, authenticated;
