-- Restore the public retail-only catalog without granting access to private
-- schemas or exposing a SECURITY DEFINER function to browser callers.
-- Both catalog tables already enforce active-course/provider RLS.
begin;

grant select (id, provider_id, slug, title, description, category,
  duration_hours, is_free, provider_enrollment_url, retail_price_cents,
  currency, status) on public.microcourses to anon, authenticated;
grant select (id, display_name, active)
  on public.microcourse_providers to anon, authenticated;

create or replace function public.get_public_microcourse_catalog()
returns table (
  id uuid, slug text, title text, description text, category text,
  duration_hours numeric, is_free boolean, provider_enrollment_url text,
  retail_price_cents integer, currency text, provider_display_name text
)
language sql stable security invoker
set search_path = ''
as $catalog$
  select m.id, m.slug, m.title, m.description, m.category,
    m.duration_hours, m.is_free, m.provider_enrollment_url,
    m.retail_price_cents, m.currency, p.display_name
  from public.microcourses m
  join public.microcourse_providers p on p.id = m.provider_id
  where m.status = 'active' and p.active
  order by m.category, m.title
$catalog$;

revoke all on function public.get_public_microcourse_catalog() from public;
grant execute on function public.get_public_microcourse_catalog() to anon, authenticated;

-- Fail closed if either exposed table has lost RLS or if internal
-- pricing/payment columns are readable by either browser role.
do $verify$
declare browser_role text;
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.microcourses'::regclass)
     or not (select relrowsecurity from pg_catalog.pg_class where oid='public.microcourse_providers'::regclass) then
    raise exception 'Microcourse catalog requires row level security';
  end if;
  foreach browser_role in array array['anon','authenticated'] loop
    if has_column_privilege(browser_role,'public.microcourses','provider_cost_cents','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','markup_bps','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','metadata','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','stripe_price_id','SELECT')
      or has_column_privilege(browser_role,'public.microcourse_providers','stripe_account_id','SELECT') then
      raise exception 'Microcourse internal fields are readable by %', browser_role;
    end if;
  end loop;
end
$verify$;

-- Exercise the exact RPC under each public API role before commit.
set local role anon;
select count(*) from public.get_public_microcourse_catalog();
reset role;
set local role authenticated;
select count(*) from public.get_public_microcourse_catalog();
reset role;
commit;
