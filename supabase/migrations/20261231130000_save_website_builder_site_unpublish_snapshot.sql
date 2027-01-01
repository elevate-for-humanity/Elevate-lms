-- save_website_builder_site: adopt the live unpublish generation into the
-- reviewed set (Dec 31, 2026).
--
-- Migration 20261129131432 (isolate_website_published_snapshots) installed
-- this function with a body whose contract the reviewed readback pins
-- (sha256 8f0d5e35…). At some point after that install, production's body
-- was replaced outside the reviewed path: the installed body
-- (sha256 c2080d76…) adds one behavior — an unpublish save
-- (p_publish = false, reason 'unpublish') also deletes the site's
-- website_publications snapshot row, so an unpublished site stops
-- serving its last published snapshot. Every other statement is
-- character-identical to the reviewed body.
--
-- The platform has been running the live body, and the reviewed
-- final-verification readback (publication_functions_match) failed
-- every release on the mismatch (first seen in controller 52950358021,
-- Dec 31, 2026, after migration 20261231044500 was repaired). This
-- migration brings the change into the reviewed path: it re-installs
-- the exact live body, so production and the reviewed source agree,
-- and the reviewed readback selects this generation by installed
-- history (websiteSaveBodyDigest in
-- reviewed-stabilization-migrations.mjs). Re-applying it is a no-op
-- against production as installed.
create or replace function public.save_website_builder_site(
  p_website_id uuid, p_actor_id uuid, p_expected_updated_at timestamptz,
  p_site_name text, p_subdomain text, p_site_config jsonb, p_publish boolean,
  p_reason text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_site public.user_websites%rowtype;
  v_backup uuid;
  v_saved jsonb;
  v_previous_marker text;
begin
  if p_actor_id is null
    or p_website_id is null or nullif(btrim(p_site_name), '') is null
    or jsonb_typeof(p_site_config) is distinct from 'object'
    or p_reason is null or p_reason not in ('save', 'publish', 'unpublish', 'restore')
    or (p_publish is true and p_reason <> 'publish')
    or (p_publish is false and p_reason <> 'unpublish')
    or (p_publish is null and p_reason not in ('save','restore')) then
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
  if p_publish is false then
    delete from public.website_publications where website_id = p_website_id;
  end if;
  if p_publish is null then
    update public.user_websites set site_name=p_site_name,subdomain=p_subdomain,
      site_config=p_site_config,updated_at=clock_timestamp()
    where id=p_website_id
    returning jsonb_build_object('id',id,'site_name',site_name,'subdomain',subdomain,
      'site_config',site_config,'is_published',is_published) into v_saved;
  else
  v_previous_marker := pg_catalog.current_setting('elevate.website_publication_write',true);
  perform pg_catalog.set_config('elevate.website_publication_write',p_website_id::text,true);
  update public.user_websites set site_name = p_site_name, subdomain = p_subdomain,
    site_config = p_site_config,
    is_published = case when p_publish is null then is_published else p_publish end,
    status = case when p_publish is true then 'published' when p_publish is false then 'draft' else status end,
    updated_at = clock_timestamp()
  where id = p_website_id
  returning jsonb_build_object('id',id,'site_name',site_name,'subdomain',subdomain,
    'site_config',site_config,'is_published',is_published) into v_saved;
  perform pg_catalog.set_config('elevate.website_publication_write',coalesce(v_previous_marker,''),true);
  end if;
  return jsonb_build_object('website',v_saved,'backupRevisionId',v_backup);
end;
$$;
revoke all on function public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text) from public,anon,authenticated;
grant execute on function public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text) to service_role;
notify pgrst, 'reload schema';
