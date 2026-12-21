-- Lane B 2026-12-12: subscriptions / cleaning / recurring billing.
-- Additive only. QuickBooks + PayPal only. Benefits and access
-- still activate only on verified payment (existing fulfillment RPCs).
begin;

-- Cleaning membership pause state (cancel already existed).
alter table public.cleaning_memberships
  add column if not exists paused_at timestamptz;

-- Dunning bookkeeping on the schedule itself.
alter table public.billing_schedules
  add column if not exists dunning_status text not null default 'none',
  add column if not exists grace_ends_at timestamptz,
  add column if not exists suspended_at timestamptz,
  add column if not exists last_dunning_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='billing_schedules_dunning_status_check') then
    alter table public.billing_schedules
      add constraint billing_schedules_dunning_status_check
      check (dunning_status in ('none','grace','suspended'));
  end if;
end $$;

-- Retry / notification ledger for failed renewals, generation failures and
-- honest PayPal not_configured reporting. One row per dedupe_key.
create table if not exists public.billing_dunning_events (
  id uuid primary key default gen_random_uuid(),
  billing_schedule_id uuid not null references public.billing_schedules(id) on delete cascade,
  billing_invoice_id uuid references public.billing_invoices(id) on delete set null,
  stage text not null check (stage in (
    'reminder','retry','grace','suspension','generation_failed','paypal_not_configured'
  )),
  status text not null check (status in ('sent','failed','recorded','not_configured')),
  channel text not null default 'system' check (channel in ('email','system')),
  recipient_email text,
  detail text,
  next_attempt_at timestamptz,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists billing_dunning_events_schedule_idx
  on public.billing_dunning_events (billing_schedule_id, created_at desc);
create index if not exists billing_dunning_events_invoice_idx
  on public.billing_dunning_events (billing_invoice_id)
  where billing_invoice_id is not null;
alter table public.billing_dunning_events enable row level security;
revoke all on table public.billing_dunning_events from public, anon, authenticated;
grant all on table public.billing_dunning_events to service_role;

-- Pause: stop future renewal invoices; current paid period/benefits remain.
create or replace function public.cleaning_pause_membership(p_membership_id uuid,p_user_id uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare m cleaning_memberships;
begin
 select * into m from cleaning_memberships where id=p_membership_id and user_id=p_user_id for update;
 if not found then raise exception 'Membership not found'; end if;
 if m.canceled_at is not null then raise exception 'Cancelled membership cannot be paused'; end if;
 update cleaning_memberships set paused_at=coalesce(paused_at,now()) where id=p_membership_id;
 update billing_schedules set status='paused',updated_at=now()
  where provider='quickbooks' and canonical_product_key='cleaning-member:'||p_membership_id
    and status='active';
end $$;

-- Resume: renewal invoices restart; never back-bill the paused stretch.
create or replace function public.cleaning_resume_membership(p_membership_id uuid,p_user_id uuid)
returns void language plpgsql security invoker set search_path=public as $$
declare m cleaning_memberships;
begin
 select * into m from cleaning_memberships where id=p_membership_id and user_id=p_user_id for update;
 if not found then raise exception 'Membership not found'; end if;
 if m.canceled_at is not null then raise exception 'Cancelled membership cannot be resumed'; end if;
 update cleaning_memberships set paused_at=null where id=p_membership_id;
 update billing_schedules
  set status='active',
      next_invoice_date=greatest(next_invoice_date, current_date),
      dunning_status='none', grace_ends_at=null, suspended_at=null,
      updated_at=now()
  where provider='quickbooks' and canonical_product_key='cleaning-member:'||p_membership_id
    and status='paused';
end $$;

revoke all on function public.cleaning_pause_membership(uuid,uuid),
  public.cleaning_resume_membership(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cleaning_pause_membership(uuid,uuid),
  public.cleaning_resume_membership(uuid,uuid) to service_role;

-- Activation on verified payment must respect pause/cancel: a renewal
-- invoice issued before pausing may still be paid (period extends), but it
-- must not resurrect renewal billing the member paused or cancelled.
create or replace function public.cleaning_activate_membership(p_invoice_id uuid) returns uuid language plpgsql security invoker set search_path=public as $$
declare i billing_invoices; m cleaning_memberships; existing_id uuid; start_time timestamptz; end_time timestamptz; result_id uuid;
begin
 select * into i from billing_invoices where id=p_invoice_id for update;
 if i.id is null or i.status<>'paid' or i.fulfillment_type<>'cleaning_membership' or i.total_cents<>1900 or lower(i.currency)<>'usd' or i.paid_at is null or i.paid_at>now()+interval '5 minutes' then raise exception 'Verified membership payment required'; end if;
 select * into m from cleaning_memberships where id=(i.fulfillment_payload->>'membership_id')::uuid for update;
 if m.id is null or lower(m.email)<>lower(i.customer_email) or m.website_id::text is distinct from (i.fulfillment_payload->>'website_id') then raise exception 'Membership invoice mismatch'; end if;
 select id into existing_id from cleaning_member_periods where invoice_id=i.id;
 if existing_id is not null then return existing_id; end if;
 select greatest(i.paid_at,coalesce(max(ends_at),i.paid_at)) into start_time from cleaning_member_periods where membership_id=m.id;
 end_time:=start_time+interval '1 month';
 insert into cleaning_member_periods(membership_id,invoice_id,starts_at,ends_at) values(m.id,i.id,start_time,end_time) returning id into result_id;
 if m.canceled_at is null and m.paused_at is null then
 insert into billing_schedules(customer_external_key,customer_name,customer_email,canonical_product_key,product_name,product_description,provider,amount_cents,cadence,next_invoice_date,status,collection_mode,collection_provider,fulfillment_type,fulfillment_payload)
 values('cleaning-member:'||m.id,m.name,m.email,'cleaning-member:'||m.id,'Platinum Cleaning Membership','Monthly membership; cleaning separate; 10% eligible savings capped at $50 per paid month.','quickbooks',1900,'monthly',end_time::date,'active','manual_invoice','none','cleaning_membership',jsonb_build_object('membership_id',m.id,'website_id',m.website_id))
 on conflict(provider,customer_external_key,canonical_product_key) do update set next_invoice_date=greatest(billing_schedules.next_invoice_date,excluded.next_invoice_date),status='active',dunning_status='none',grace_ends_at=null,suspended_at=null,updated_at=now();
 end if;
 return result_id;
end $$;
revoke all on function public.cleaning_activate_membership(uuid) from public,anon,authenticated;
grant execute on function public.cleaning_activate_membership(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
