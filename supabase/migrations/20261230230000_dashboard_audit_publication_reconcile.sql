-- Dashboard audit 2026-12-30 (surface 1, tenant/owner sites):
-- website_publications is the published snapshot, but two flag columns on
-- user_websites (status, is_published) could diverge from it when a writer
-- bypassed save_website_builder_site. Observed in production:
--   * subdomain 'invicta': status='published', publication row present,
--     is_published=false -> loadPublishedSiteBySubdomain returned null and
--     invicta.elevateforhumanity.org served "Site not found" for a site
--     whose last recorded builder action was a publish (2026-12-25).
--   * subdomain 'elizabeth-greene-f4av': is_published=true with a
--     publication row, but status='active'.
-- Reconcile the flags to the recorded publication state, and make the
-- save RPC keep the three representations in lockstep from now on:
-- unpublish now removes the publication snapshot as well as clearing
-- is_published/status, so a publication row can only exist for a site
-- that is actually published.
begin;
set local lock_timeout = '10s';
lock table public.user_websites in share row exclusive mode;

update public.user_websites w
set is_published = true
where w.status = 'published'
  and w.is_published is distinct from true
  and exists (select 1 from public.website_publications p where p.website_id = w.id);

update public.user_websites w
set status = 'published'
where w.is_published = true
  and w.status is distinct from 'published'
  and exists (select 1 from public.website_publications p where p.website_id = w.id);

create or replace function public.save_website_builder_site(p_website_id uuid, p_actor_id uuid, p_expected_updated_at timestamp with time zone, p_site_name text, p_subdomain text, p_site_config jsonb, p_publish boolean, p_reason text)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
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
$function$;
commit;
