-- Dec 7, 2026 (addendum C) — CORRECTED Dec 8, 2026 at Elizabeth Greene's
-- direction. The original draft of this migration dropped and recreated
-- public.get_public_microcourse_catalog() with provider_cost_cents and
-- markup_cents added to its result, which published Elevate's internal
-- provider cost and markup to anonymous and student callers, and the
-- storefront began displaying the split ("Provider price + Elevate
-- markup") on the public catalog page. That draft must NOT be applied.
--
-- The rule this corrected version enforces:
--   * Students and the public see ONLY the final retail price.
--   * Internal cost and markup are administrators-only data.
--   * The existing public catalog function keeps its original, secure
--     shape (20260906173000) — it is restored, never widened.
--   * Pricing calculations are untouched: retail_price_cents stays the
--     generated column defined in 20260906160000 (provider cost with the
--     5000 bps markup, rounded up). No column, formula, or value changes.
--   * The whole migration is one transaction: any failure rolls back
--     every change in this file.
--
-- The file is convergent: whether or not the earlier draft was applied,
-- running this version leaves the database in the same safe state.
--
-- Companion changes (tracked with this migration): the public
-- microcourses page and cart stop requesting and rendering
-- provider_cost_cents / markup_cents, and the matching column revoke
-- for the `authenticated` role ships as
-- 20261208120000_microcourse_internal_pricing_lockdown.sql, after the
-- Dec 8, 2026 audit confirmed no code path reads those columns under a
-- student session (checkout already reads pricing through the admin
-- client).

begin;

-- 1. Public catalog RPC: restore the original retail-only shape.
--    Changing a RETURNS TABLE shape requires dropping the function
--    first; the drop and recreate happen inside this transaction, so a
--    failure leaves the previous definition in place.
drop function if exists public.get_public_microcourse_catalog();

create function public.get_public_microcourse_catalog()
returns table (
  id uuid,
  slug text,
  title text,
  description text,
  category text,
  duration_hours numeric,
  is_free boolean,
  provider_enrollment_url text,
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

-- 2. Admin catalog RPC: the full pricing split, administrators only.
--    Follows the platform's admin-function convention (see
--    admin_traffic_summary, admin_approve_progress_entries): execute is
--    granted to service_role only, so the split is reachable solely
--    through server-side admin routes, never from a browser or a
--    student session. markup_cents is derived exactly as the storefront
--    derived it (retail - provider cost); nothing is recalculated or
--    stored differently.
create or replace function public.admin_microcourse_catalog()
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
  markup_bps integer,
  markup_cents integer,
  retail_price_cents integer,
  currency text,
  provider_display_name text,
  status text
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
    m.markup_bps,
    (m.retail_price_cents - m.provider_cost_cents) as markup_cents,
    m.retail_price_cents,
    m.currency,
    p.display_name,
    m.status
  from public.microcourses m
  join public.microcourse_providers p on p.id = m.provider_id
  order by m.category, m.title
$$;

revoke all on function public.admin_microcourse_catalog() from public, anon, authenticated;
grant execute on function public.admin_microcourse_catalog() to service_role;

-- 3. Close the direct-table leak for anonymous callers: the "public
--    reads active microcourses" row policy (20260906160000) lets the
--    anon role select whole rows, including the internal pricing
--    columns. Row policies cannot hide individual columns, so the
--    internal columns are revoked at the column level for anon. The
--    public catalog keeps working through the retail-only RPC above.
--    NOTE: the matching revoke for `authenticated` ships separately as
--    20261208120000_microcourse_internal_pricing_lockdown.sql.
revoke select (provider_cost_cents, markup_bps)
  on table public.microcourses
  from anon;

commit;
