-- Comms pipeline backfill: guarded, idempotent data repair.
-- Safe to re-run. No rows are deleted; dead-letter and review states are preserved.

-- 1. notification_outbox: make queued rows claimable now; recover stale processing.
update public.notification_outbox
set next_attempt_at = now()
where status = 'queued'
  and not coalesce(dead_letter, false)
  and scheduled_for <= now()
  and next_attempt_at is null;

update public.notification_outbox
set status = 'queued',
    claim_token = null,
    processed_at = null,
    next_attempt_at = now()
where status = 'processing'
  and not coalesce(dead_letter, false)
  and coalesce(delivery_started_at, processed_at, created_at) < now() - interval '10 minutes';

-- 2. communication_email_outbox: requeue the failed rows so the fixed worker can
-- retry them. This table has no attempts column, so only the status and receipt
-- fields are reset; the worker's own retry accounting applies from here.
update public.communication_email_outbox
set status = 'pending',
    error_message = null,
    provider_message_id = null,
    sent_at = null
where status = 'failed';

-- 3. push_subscriptions: reactivate rows with a null active flag and repair
-- app='unknown' where the stored origin/scope identifies the app.
update public.push_subscriptions
set active = true,
    updated_at = now()
where active is null;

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
end,
updated_at = now()
where app = 'unknown' and origin is not null;

-- 4. phone_callback_tasks: make recent 'new' rows claimable now; rows older
-- than 30 days are deliberately left alone.
update public.phone_callback_tasks
set next_attempt_at = now(),
    updated_at = now()
where status = 'new'
  and created_at >= now() - interval '30 days'
  and next_attempt_at is null;

-- 5. interoffice_sms_outbox: review_required rows are NOT auto-released.
-- They stay held until an operator sets reviewed_by and reviewed_at; the
-- processor's approval gate moves only those rows back to pending.
