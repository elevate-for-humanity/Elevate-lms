-- Website collaborators: bounded per-site owner access (Dec 26, 2026).
--
-- Root need, proven live Dec 26, 2026: tenant-site owners who are customers
-- (not platform staff) had no way to reach their own site's backend.
-- canManageHostedWebsite only recognized the site's creating account or
-- platform staff (admin/super_admin/staff) holding an org_admin/org_owner
-- membership in the site's organization. A customer owner such as Legacy 83
-- Business (info@legacy83business.com) had no account-level path at all, and
-- the builder editor additionally sits behind an individual 'website-builder'
-- app subscription.
--
-- This table grants a named person (by account id once known, or by email
-- before their first sign-in) a bounded role on ONE website. It is checked
-- only inside canManageHostedWebsite, so every existing consumer of that
-- helper (builder pages, site APIs, hiring review) inherits the grant, and
-- nothing outside the granted website is exposed. RLS is enabled with no
-- public policies: all reads/writes go through the service-role admin client
-- after the canManage check, matching website_domains / tenant_site_leads.

create table if not exists public.website_collaborators (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null references public.user_websites(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  email text not null,
  role text not null default 'owner',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint website_collaborators_role_check check (role in ('owner', 'editor', 'viewer')),
  constraint website_collaborators_email_lowercase check (email = lower(email))
);

create unique index if not exists website_collaborators_site_email_key
  on public.website_collaborators (website_id, email);

create index if not exists website_collaborators_user_idx
  on public.website_collaborators (user_id)
  where user_id is not null;

alter table public.website_collaborators enable row level security;

comment on table public.website_collaborators is
  'Bounded per-website owner/editor grants for customer site owners. Access is evaluated server-side via canManageHostedWebsite; RLS stays closed to anon/authenticated roles.';
