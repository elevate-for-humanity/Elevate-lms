-- Public rendering must never read an editable Website Builder draft.
create table public.website_publications (
  website_id uuid primary key references public.user_websites(id) on delete cascade,
  subdomain text not null unique,
  site_name text not null,
  site_config jsonb not null check (jsonb_typeof(site_config) = 'object'),
  published_at timestamptz not null default now()
);
alter table public.website_publications enable row level security;
revoke all on public.website_publications from public, anon, authenticated;
grant select, insert, update, delete on public.website_publications to service_role;

-- Preserve the configuration that is live at migration time, once. Subsequent
-- draft writes, PARIS edits and revision restores cannot replace this snapshot.
insert into public.website_publications(website_id, subdomain, site_name, site_config)
select id, subdomain, coalesce(site_name, subdomain), site_config
from public.user_websites
where is_published is true and subdomain is not null
  and jsonb_typeof(site_config) = 'object';

-- System provisioning may precede Auth account creation; a null revision actor
-- represents that service-only operation without inventing a user identity.
alter table public.website_revisions alter column user_id drop not null;

-- The API authorizes exact-site management and validates the complete proposed
-- configuration before calling this service-only function. The expected write
-- token binds that validation to the same draft that is atomically published.
create or replace function public.save_website_builder_site(
  p_website_id uuid, p_actor_id uuid, p_expected_updated_at timestamptz,
  p_site_name text, p_subdomain text, p_site_config jsonb, p_publish boolean,
  p_reason text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_site public.user_websites%rowtype;
  v_backup uuid;
  v_saved jsonb;
begin
  if (p_actor_id is null and p_reason is distinct from 'provision')
    or p_website_id is null or nullif(btrim(p_site_name), '') is null
    or jsonb_typeof(p_site_config) is distinct from 'object'
    or p_reason is null or p_reason not in ('save', 'publish', 'unpublish', 'restore', 'provision') then
    raise exception 'Invalid website save' using errcode = '22023';
  end if;
  if p_publish is true and (p_subdomain is null
    or p_subdomain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
    or nullif(btrim(p_site_config #>> '{homepage,heroTitle}'), '') is null
    or nullif(btrim(p_site_config #>> '{branding,primaryColor}'), '') is null) then
    raise exception 'Invalid website publication' using errcode = '22023';
  end if;
  select * into v_site from public.user_websites where id = p_website_id for update;
  if not found then raise exception 'Website not found' using errcode = 'P0404'; end if;
  if v_site.updated_at is distinct from p_expected_updated_at then
    raise exception 'Website changed before save' using errcode = 'P0409';
  end if;
  insert into public.website_revisions(website_id,user_id,site_name,subdomain,site_config,is_published,reason)
  values(v_site.id,p_actor_id,v_site.site_name,v_site.subdomain,v_site.site_config,v_site.is_published,p_reason)
  returning id into v_backup;
  if p_publish is true then
    insert into public.website_publications(website_id,subdomain,site_name,site_config,published_at)
    values(p_website_id,p_subdomain,p_site_name,p_site_config,clock_timestamp())
    on conflict(website_id) do update set subdomain = excluded.subdomain,
      site_name = excluded.site_name, site_config = excluded.site_config, published_at = excluded.published_at;
  end if;
  update public.user_websites set site_name = p_site_name, subdomain = p_subdomain,
    site_config = p_site_config,
    is_published = case when p_publish is null then is_published else p_publish end,
    status = case when p_publish is true then 'published' when p_publish is false then 'draft' else status end,
    updated_at = clock_timestamp()
  where id = p_website_id
  returning jsonb_build_object('id',id,'site_name',site_name,'subdomain',subdomain,
    'site_config',site_config,'is_published',is_published) into v_saved;
  return jsonb_build_object('website',v_saved,'backupRevisionId',v_backup);
end;
$$;
revoke all on function public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text) from public,anon,authenticated;
grant execute on function public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text) to service_role;
notify pgrst, 'reload schema';
