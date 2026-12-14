-- Keep withdrawn as the closed state understood by all existing workers.
-- A recorded refusal cannot be reopened by delivery retries.
alter table public.cleaning_offers
  add column if not exists declined_at timestamptz
  constraint cleaning_decline_is_final check (declined_at is null or status = 'withdrawn');

create or replace function public.cleaning_decline_offer(
  p_offer_id uuid, p_website_id uuid, p_token_hash text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  j public.cleaning_jobs;
  o public.cleaning_offers;
begin
  -- Match acceptance, cancellation and delivery reissue lock order.
  select job.* into j from public.cleaning_jobs job
    join public.cleaning_offers offer on offer.job_id = job.id
    where job.website_id = p_website_id and offer.website_id = p_website_id
      and offer.id = p_offer_id and offer.token_hash = p_token_hash
    for update of job;
  if j.id is null then raise exception 'Offer unavailable'; end if;
  select * into o from public.cleaning_offers
    where id = p_offer_id and website_id = p_website_id and job_id = j.id
      and token_hash = p_token_hash for update;
  if o.id is null or o.expires_at <= clock_timestamp() then raise exception 'Offer unavailable'; end if;
  perform 1 from public.cleaning_providers
    where id = o.provider_id and website_id = p_website_id and eligibility = 'eligible' and opted_in for share;
  if not found then raise exception 'Offer unavailable'; end if;
  if o.declined_at is not null then return true; end if;
  if o.status <> 'open' or j.status <> 'offered' or j.starts_at <= clock_timestamp() then
    raise exception 'Offer unavailable';
  end if;
  update public.cleaning_offers set declined_at = clock_timestamp(), status = 'withdrawn' where id = o.id;
  update public.cleaning_outbox set status = 'suppressed', capability = null
    where offer_id = o.id and website_id = p_website_id and status = 'pending';
  if not exists (select 1 from public.cleaning_offers
      where job_id = j.id and status = 'open' and expires_at > clock_timestamp()) then
    insert into public.cleaning_outbox(website_id, job_id, kind, dedupe_key)
      values(j.website_id, j.id, 'request', 'offers-declined:' || j.id)
      on conflict (dedupe_key) do nothing;
  end if;
  return true;
end $$;
revoke all on function public.cleaning_decline_offer(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.cleaning_decline_offer(uuid,uuid,text) to service_role;
