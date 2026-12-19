-- Comms pipeline buildout: push channel, worker claim RPCs, queue columns.
-- Idempotent and additive; safe to re-run on the live database and a fresh rebuild.

-- 1. Push channel on the notification outbox.
alter type public.notification_channel add value if not exists 'push';

-- A push row is valid with a recipient_id (or a fallback to_email). Email and
-- SMS rules are unchanged. Compare channel::text so the new enum value is not
-- used inside this transaction.
alter table public.notification_outbox
  drop constraint if exists valid_recipient;
alter table public.notification_outbox
  add constraint valid_recipient check (
    (channel::text = 'email' and to_email is not null)
    or (channel::text = 'sms' and to_phone is not null)
    or (channel::text = 'push' and (recipient_id is not null or to_email is not null))
  );

alter table public.notification_outbox
  add column if not exists next_attempt_at timestamptz;

create index if not exists idx_notification_outbox_claim
  on public.notification_outbox (status, channel, scheduled_for)
  where status = 'queued';

-- 2. push_subscriptions cleanup and delivery health columns.
create unique index if not exists push_subscriptions_endpoint_uidx
  on public.push_subscriptions (endpoint);

alter table public.push_subscriptions
  add column if not exists last_success_at timestamptz,
  add column if not exists last_error text,
  add column if not exists failure_count integer not null default 0,
  add column if not exists device_label text;

update public.push_subscriptions
set app = case
  when origin ilike '%phone.elevateforhumanity.org%' then 'phone'
  when origin ilike '%admin.elevateforhumanity.org%' and scope = '/mail/' then 'mail'
  when origin ilike '%admin.elevateforhumanity.org%' and scope = '/phone/' then 'phone'
  when origin ilike '%admin.elevateforhumanity.org%' and scope = '/studio/' then 'dev-studio'
  when origin ilike '%admin.elevateforhumanity.org%' then 'admin'
  when origin ilike '%app.elevateforhumanity.org%' then 'lms'
  when origin ilike '%elevateforhumanity.org%' then 'lms'
  else app
end
where app = 'unknown' and origin is not null;

-- 3. phone_callback_tasks worker columns and statuses.
alter table public.phone_callback_tasks
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists claimed_at timestamptz,
  add column if not exists claimed_by uuid,
  add column if not exists last_error text,
  add column if not exists resolved_at timestamptz;

alter table public.phone_callback_tasks
  drop constraint if exists phone_callback_tasks_status_check;
alter table public.phone_callback_tasks
  add constraint phone_callback_tasks_status_check
  check (status in ('new', 'acknowledged', 'contacted', 'resolved', 'in_progress', 'failed'));

create index if not exists phone_callback_tasks_claim_idx
  on public.phone_callback_tasks (status, next_attempt_at, created_at)
  where status = 'new';

-- 4. interoffice_sms_outbox worker and approval-gate columns.
alter table public.interoffice_sms_outbox
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_error text,
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz;

create index if not exists interoffice_sms_outbox_claim_idx
  on public.interoffice_sms_outbox (status, next_attempt_at, created_at)
  where status = 'pending';

-- 5. Claim RPCs (SECURITY DEFINER, FOR UPDATE SKIP LOCKED).
create or replace function public.claim_notification_outbox(p_channel text, p_limit integer default 10)
returns setof public.notification_outbox
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_channel public.notification_channel;
begin
  if p_channel not in ('email', 'sms', 'push') then
    raise exception 'Invalid notification channel: %', p_channel;
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid notification claim limit';
  end if;
  v_channel := p_channel::public.notification_channel;

  return query
  with candidates as (
    select o.id
    from public.notification_outbox o
    where o.status = 'queued'
      and o.channel = v_channel
      and not coalesce(o.dead_letter, false)
      and not coalesce(o.review_required, false)
      and o.scheduled_for <= now()
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
      and coalesce(o.attempts, 0) < least(coalesce(o.max_attempts, 5), 5)
    order by o.created_at, o.id
    for update skip locked
    limit p_limit
  )
  update public.notification_outbox o
  set status = 'processing',
      processed_at = now(),
      delivery_started_at = now(),
      claim_token = gen_random_uuid()
  from candidates c
  where o.id = c.id
  returning o.*;
end;
$$;

revoke all on function public.claim_notification_outbox(text, integer) from public, anon, authenticated;
grant execute on function public.claim_notification_outbox(text, integer) to service_role;

create or replace function public.claim_phone_callbacks(p_limit integer default 10)
returns setof public.phone_callback_tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid callback claim limit';
  end if;

  return query
  with candidates as (
    select t.id
    from public.phone_callback_tasks t
    where t.status = 'new'
      and (t.next_attempt_at is null or t.next_attempt_at <= now())
      and coalesce(t.attempts, 0) < 5
      and t.created_at >= now() - interval '30 days'
    order by t.created_at, t.id
    for update skip locked
    limit p_limit
  )
  update public.phone_callback_tasks t
  set status = 'in_progress',
      claimed_at = now(),
      claimed_by = gen_random_uuid(),
      updated_at = now()
  from candidates c
  where t.id = c.id
  returning t.*;
end;
$$;

revoke all on function public.claim_phone_callbacks(integer) from public, anon, authenticated;
grant execute on function public.claim_phone_callbacks(integer) to service_role;

create or replace function public.claim_interoffice_sms(p_limit integer default 20)
returns setof public.interoffice_sms_outbox
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid SMS claim limit';
  end if;

  return query
  with candidates as (
    select s.id
    from public.interoffice_sms_outbox s
    where s.status = 'pending'
      and (s.next_attempt_at is null or s.next_attempt_at <= now())
      and coalesce(s.attempts, 0) < 5
    order by s.created_at, s.id
    for update skip locked
    limit p_limit
  )
  update public.interoffice_sms_outbox s
  set status = 'processing',
      attempts = coalesce(s.attempts, 0) + 1,
      updated_at = now()
  from candidates c
  where s.id = c.id
  returning s.*;
end;
$$;

revoke all on function public.claim_interoffice_sms(integer) from public, anon, authenticated;
grant execute on function public.claim_interoffice_sms(integer) to service_role;

-- 6. Release claims older than five minutes back to their queued state.
create or replace function public.release_stale_claims()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_notifications integer;
  v_callbacks integer;
  v_sms integer;
begin
  update public.notification_outbox
  set status = 'queued',
      claim_token = null,
      processed_at = null,
      next_attempt_at = now()
  where status = 'processing'
    and coalesce(delivery_started_at, processed_at, created_at) < now() - interval '5 minutes'
    and not coalesce(dead_letter, false);
  get diagnostics v_notifications = row_count;

  update public.phone_callback_tasks
  set status = 'new',
      claimed_at = null,
      claimed_by = null,
      next_attempt_at = now(),
      updated_at = now()
  where status = 'in_progress'
    and coalesce(claimed_at, updated_at, created_at) < now() - interval '5 minutes';
  get diagnostics v_callbacks = row_count;

  update public.interoffice_sms_outbox
  set status = 'pending',
      next_attempt_at = now(),
      updated_at = now()
  where status = 'processing'
    and coalesce(updated_at, created_at) < now() - interval '5 minutes';
  get diagnostics v_sms = row_count;

  return jsonb_build_object(
    'notifications', v_notifications,
    'callbacks', v_callbacks,
    'sms', v_sms
  );
end;
$$;

revoke all on function public.release_stale_claims() from public, anon, authenticated;
grant execute on function public.release_stale_claims() to service_role;
