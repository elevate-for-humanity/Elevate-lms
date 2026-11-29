-- QA-only forward reconciliation of the previously applied publication migration.
-- This file has not been applied; retain the original QA alias in its ledger.
-- Never fabricate missing audit actors or copy student data.
do $$ begin
  if to_regclass('private.qa_environment_identity') is null then
    raise exception 'QA identity required';
  end if;
  if (select array_agg(project_ref) from private.qa_environment_identity)
     is distinct from array['isdgjcdabhxxozarmxta']::text[] then
    raise exception 'Wrong QA project';
  end if;
  if exists(select 1 from public.website_revisions where user_id is null) then
    raise exception 'Existing null revision actors require separate audit review';
  end if;
end $$;
set local lock_timeout = '10s';
lock table public.user_websites in share row exclusive mode;
alter table public.website_revisions alter column user_id set not null;
insert into public.website_publications(website_id,subdomain,site_name,site_config)
select id,subdomain,coalesce(site_name,subdomain),site_config from public.user_websites
where is_published is true and subdomain is not null and jsonb_typeof(site_config)='object'
on conflict(website_id) do nothing;
drop trigger if exists capture_website_publication_insert on public.user_websites;
drop trigger if exists capture_website_publication_update on public.user_websites;
drop function if exists public.capture_website_publication_intent();
drop trigger if exists guard_website_publication_insert on public.user_websites;
drop trigger if exists guard_website_publication_update on public.user_websites;
-- Legacy restore and Publish both write is_published, so their intent cannot be
-- distinguished safely. Reject legacy publication-state writes after backfill
-- until the snapshot-aware server is deployed. Draft edits remain available.
-- The transaction-local row marker routes only the service-only RPC below; it
-- grants no authority: untrusted database roles are always rejected as well.
create or replace function public.guard_website_publication_cutover()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    raise exception 'Publication requires the server publication service' using errcode = '42501';
  end if;
  if pg_catalog.current_setting('elevate.website_publication_write',true) is distinct from new.id::text then
    raise exception 'Website publication requires the updated server. Retry after deployment completes.' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_website_publication_cutover() from public,anon,authenticated;
grant execute on function public.guard_website_publication_cutover() to service_role;
create trigger guard_website_publication_insert before insert on public.user_websites
for each row when (new.is_published is true) execute function public.guard_website_publication_cutover();
create trigger guard_website_publication_update before update of is_published on public.user_websites
for each row execute function public.guard_website_publication_cutover();

-- Preserve the existing non-null revision actor audit requirement.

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
  if p_publish is null then
    -- Deliberately omit is_published: Save is never a publication intent.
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
