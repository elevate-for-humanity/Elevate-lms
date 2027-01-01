-- 20260806182536_consolidate_website_workspaces: record of the migration applied to production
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

-- Make user_websites/website_pages the canonical tenant website contract.
-- Seed one editable website when an organization owner is assigned.

create unique index if not exists user_websites_one_per_organization_idx
  on public.user_websites (organization_id)
  where organization_id is not null;

create unique index if not exists website_pages_website_slug_idx
  on public.website_pages (website_id, slug)
  where website_id is not null and slug is not null;

drop policy if exists auth_read_user_websites on public.user_websites;
drop policy if exists auth_read_website_pages on public.website_pages;

create policy user_websites_organization_members
on public.user_websites for all to authenticated
using (
  exists (
    select 1
    from public.organization_users ou
    where ou.organization_id = user_websites.organization_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
  )
)
with check (
  exists (
    select 1
    from public.organization_users ou
    where ou.organization_id = user_websites.organization_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
);

create policy website_pages_organization_members
on public.website_pages for all to authenticated
using (
  exists (
    select 1
    from public.user_websites w
    join public.organization_users ou on ou.organization_id = w.organization_id
    where w.id = website_pages.website_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
  )
)
with check (
  exists (
    select 1
    from public.user_websites w
    join public.organization_users ou on ou.organization_id = w.organization_id
    where w.id = website_pages.website_id
      and ou.user_id = (select auth.uid())
      and ou.status = 'active'
      and ou.role in ('org_owner', 'org_admin')
  )
);

create or replace function private.seed_organization_website()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_website_id uuid;
  v_name text;
  v_slug text;
begin
  if new.role not in ('org_owner', 'org_admin') or new.status <> 'active' then
    return new;
  end if;

  select o.name, o.slug into v_name, v_slug
  from public.organizations o
  where o.id = new.organization_id;

  if v_name is null then return new; end if;

  insert into public.user_websites (
    user_id, organization_id, subdomain, site_name, template_id,
    status, is_published, site_config
  ) values (
    new.user_id, new.organization_id, v_slug, v_name, 'workforce-default',
    'active', false,
    jsonb_build_object(
      'siteName', v_name,
      'tagline', 'Building pathways to opportunity',
      'primaryColor', '#1d4ed8',
      'contactEmail', ''
    )
  )
  on conflict (organization_id) where organization_id is not null
  do update set updated_at = now()
  returning id into v_website_id;

  insert into public.website_pages (
    website_id, name, slug, is_home, status, blocks
  ) values (
    v_website_id, 'Home', 'home', true, 'active',
    jsonb_build_array(
      jsonb_build_object(
        'type', 'hero',
        'heading', v_name,
        'body', 'Building pathways to opportunity',
        'buttonText', 'Get Started',
        'buttonUrl', '/contact'
      )
    )
  )
  on conflict (website_id, slug) where website_id is not null and slug is not null
  do nothing;

  return new;
end;
$$;

revoke all on function private.seed_organization_website() from public, anon, authenticated;

drop trigger if exists seed_organization_website_on_owner on public.organization_users;
create trigger seed_organization_website_on_owner
after insert or update of role, status on public.organization_users
for each row execute function private.seed_organization_website();

comment on table public.user_websites is
  'Canonical organization website workspace. One row per organization.';
comment on table public.website_pages is
  'Canonical editable pages belonging to user_websites.';
