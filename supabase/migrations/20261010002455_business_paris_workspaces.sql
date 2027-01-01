-- 20261010002455_business_paris_workspaces: record of the migration applied to production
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

-- Every saved business website gets one PARIS workspace, independently of its
-- hostname. Billing still controls runtime access; this creates no entitlement.
create schema if not exists website_paris_private;
revoke all on schema website_paris_private from public, anon, authenticated;

create table public.website_paris_workspaces (
  website_id uuid primary key references public.user_websites(id) on delete cascade,
  enabled boolean not null default true,
  welcome_message text not null default 'Hello, I am PARIS. How can I help you with this business?',
  public_instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(welcome_message) <= 500),
  check (length(public_instructions) <= 2400)
);
create table public.website_paris_messages (
  id bigint generated always as identity primary key,
  website_id uuid not null references public.website_paris_workspaces(website_id) on delete cascade,
  session_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  audience text not null check (audience in ('owner','visitor')),
  role text not null check (role in ('user','assistant')),
  content text not null check (length(content) between 1 and 8000),
  created_at timestamptz not null default now()
);
create index website_paris_messages_session_idx on public.website_paris_messages(website_id, audience, session_id, id desc);
create index website_paris_messages_user_idx on public.website_paris_messages(user_id);
create table public.website_paris_rate_windows (
  website_id uuid not null references public.website_paris_workspaces(website_id) on delete cascade,
  bucket timestamptz not null,
  identity text not null,
  requests integer not null default 0,
  primary key (website_id, bucket, identity)
);
alter table public.website_paris_workspaces enable row level security;
alter table public.website_paris_messages enable row level security;
alter table public.website_paris_rate_windows enable row level security;
revoke all on public.website_paris_workspaces, public.website_paris_messages, public.website_paris_rate_windows from anon, authenticated;
grant select on public.website_paris_workspaces, public.website_paris_messages to authenticated;
grant all on public.website_paris_workspaces, public.website_paris_messages, public.website_paris_rate_windows to service_role;
grant usage, select on sequence public.website_paris_messages_id_seq to service_role;

create policy paris_business_managers_read on public.website_paris_workspaces for select to authenticated using (
  exists (select 1 from public.user_websites w where w.id=website_id and
    (w.user_id=(select auth.uid()) or exists (
      select 1 from public.organization_users ou where ou.organization_id=w.organization_id
      and ou.user_id=(select auth.uid()) and ou.status='active' and ou.role in ('org_owner','org_admin'))))
);
create policy paris_business_managers_read_messages on public.website_paris_messages for select to authenticated using (
  exists (select 1 from public.website_paris_workspaces p where p.website_id=website_paris_messages.website_id)
);

create function website_paris_private.provision_site_workspace() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.website_paris_workspaces(website_id) values(new.id) on conflict do nothing;
  return new;
end;
$$;
revoke all on function website_paris_private.provision_site_workspace() from public, anon, authenticated;
create trigger provision_business_paris after insert on public.user_websites for each row
execute function website_paris_private.provision_site_workspace();
insert into public.website_paris_workspaces(website_id) select id from public.user_websites on conflict do nothing;

-- Server-only, transactional purchase provisioning. Repeated invoice fulfillment
-- reuses the owner's website and never creates duplicate customers or trials.
create function public.ensure_paid_builder_paris(p_user_id uuid, p_site_name text, p_site_config jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_site_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('builder-paris:'||p_user_id::text,0));
  if not exists(select 1 from public.user_app_subscriptions where user_id=p_user_id and app_slug='website-builder' and status='active') then
    raise exception 'Active Website Builder subscription required';
  end if;
  select id into v_site_id from public.user_websites where user_id=p_user_id order by created_at,id limit 1;
  if v_site_id is null then
    insert into public.user_websites(user_id,site_name,site_config,is_published,status)
    values(p_user_id,left(p_site_name,120),p_site_config,false,'draft') returning id into v_site_id;
  end if;
  insert into public.website_paris_workspaces(website_id) values(v_site_id) on conflict do nothing;
  return v_site_id;
end;
$$;
revoke all on function public.ensure_paid_builder_paris(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.ensure_paid_builder_paris(uuid,text,jsonb) to service_role;

-- Atomic distributed budget protects inference even when Redis is unavailable.
create function public.consume_business_paris_request(p_website_id uuid, p_identity text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_session integer; v_site integer;
begin
  if length(p_identity) not between 1 and 100 then raise exception 'Invalid session'; end if;
  if not exists(select 1 from public.website_paris_workspaces where website_id=p_website_id and enabled) then return false; end if;
  insert into public.website_paris_rate_windows(website_id,bucket,identity,requests)
    values(p_website_id,pg_catalog.date_trunc('hour',now()),'site',1)
    on conflict(website_id,bucket,identity) do update set requests=website_paris_rate_windows.requests+1
    returning requests into v_site;
  if v_site>500 then return false; end if;
  insert into public.website_paris_rate_windows(website_id,bucket,identity,requests)
    values(p_website_id,pg_catalog.date_trunc('minute',now()),p_identity,1)
    on conflict(website_id,bucket,identity) do update set requests=website_paris_rate_windows.requests+1
    returning requests into v_session;
  delete from public.website_paris_rate_windows where website_id=p_website_id and bucket<now()-interval '2 hours';
  return v_session<=12;
end;
$$;
revoke all on function public.consume_business_paris_request(uuid,text) from public, anon, authenticated;
grant execute on function public.consume_business_paris_request(uuid,text) to service_role;
