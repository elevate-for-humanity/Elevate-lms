-- 20261022045451_durable_paypal_reconciliation: record of the migration applied to production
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

-- New attempts only. No historical paid invoice is guessed or decremented.
create table public.paypal_payment_reconciliations (
  payment_id text primary key,
  subscription_id text not null,
  billing_schedule_id uuid not null references public.billing_schedules(id),
  billing_invoice_id uuid unique references public.billing_invoices(id),
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null check (currency = 'USD'),
  paid_at timestamptz not null,
  state text not null default 'reserved' check (state in ('reserved','invoice_ready','payment_recording','payment_confirmed','finalized')),
  quickbooks_payment jsonb,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.paypal_payment_reconciliations enable row level security;
revoke all on public.paypal_payment_reconciliations from public, anon, authenticated;
grant select, insert, update on public.paypal_payment_reconciliations to service_role;

create function public.reserve_paypal_reconciliation(
  p_payment_id text, p_subscription_id text, p_amount_cents bigint, p_currency text, p_paid_at timestamptz
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  attempt public.paypal_payment_reconciliations%rowtype;
  schedule public.billing_schedules%rowtype;
  created boolean := false;
begin
  if p_payment_id is null or btrim(p_payment_id) = '' or p_subscription_id is null
    or btrim(p_subscription_id) = '' or p_amount_cents is null or p_amount_cents <= 0
    or p_currency is distinct from 'USD' or p_paid_at is null or not isfinite(p_paid_at) then
    raise exception 'Invalid PayPal payment facts';
  end if;
  select * into attempt from public.paypal_payment_reconciliations where payment_id = p_payment_id;
  if not found then
    select * into strict schedule from public.billing_schedules
      where collection_provider = 'paypal' and provider_subscription_id = p_subscription_id;
    if schedule.amount_cents is distinct from p_amount_cents then raise exception 'PayPal payment amount mismatch'; end if;
    -- Old invoice failures/paid rows may already have remote effects. Never replay them.
    if exists (select 1 from public.billing_invoices where idempotency_key = 'paypal:' || p_payment_id
      or (collection_provider = 'paypal' and provider_payment_id = p_payment_id)) then
      raise exception 'Historical PayPal invoice requires manual reconciliation';
    end if;
    insert into public.paypal_payment_reconciliations(payment_id,subscription_id,billing_schedule_id,amount_cents,currency,paid_at)
      values(p_payment_id,p_subscription_id,schedule.id,p_amount_cents,p_currency,p_paid_at)
      on conflict (payment_id) do nothing returning * into attempt;
    created := found;
    if not created then
      select * into strict attempt from public.paypal_payment_reconciliations where payment_id = p_payment_id;
    end if;
  end if;
  if attempt.subscription_id <> p_subscription_id or attempt.amount_cents <> p_amount_cents
    or attempt.currency <> p_currency then
    raise exception 'PayPal payment identity mismatch';
  end if;
  return to_jsonb(attempt) || jsonb_build_object('created',created);
end;
$$;
revoke all on function public.reserve_paypal_reconciliation(text,text,bigint,text,timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_paypal_reconciliation(text,text,bigint,text,timestamptz) to service_role;

create function public.finalize_paypal_reconciliation(p_payment_id text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  attempt public.paypal_payment_reconciliations%rowtype;
  invoice public.billing_invoices%rowtype;
  schedule public.billing_schedules%rowtype;
  remaining integer;
  next_date date;
begin
  select * into strict attempt from public.paypal_payment_reconciliations where payment_id = p_payment_id for update;
  if attempt.state = 'finalized' then
    return jsonb_build_object('billing_schedule_id',attempt.billing_schedule_id,'already_processed',true);
  end if;
  if attempt.state <> 'payment_confirmed' or nullif(attempt.quickbooks_payment->>'Id','') is null then
    raise exception 'Confirmed QuickBooks payment receipt required';
  end if;
  select * into strict invoice from public.billing_invoices where id = attempt.billing_invoice_id for update;
  select * into strict schedule from public.billing_schedules where id = attempt.billing_schedule_id for update;
  if invoice.provider is distinct from 'quickbooks' or invoice.provider_invoice_id is null
    or invoice.idempotency_key is distinct from 'paypal:' || attempt.payment_id
    or invoice.total_cents is distinct from attempt.amount_cents or invoice.currency is distinct from attempt.currency
    or schedule.collection_provider is distinct from 'paypal' or schedule.provider_subscription_id is distinct from attempt.subscription_id
    or schedule.amount_cents is distinct from attempt.amount_cents
    or (invoice.billing_schedule_id is not null and invoice.billing_schedule_id <> schedule.id)
    or (invoice.provider_payment_id is not null and invoice.provider_payment_id <> attempt.payment_id)
    or invoice.status not in ('open','past_due','paid') then
    raise exception 'PayPal ledger identity mismatch';
  end if;
  if nullif(invoice.provider_payload#>>'{CustomerRef,value}', '') is null
    or round((attempt.quickbooks_payment->>'TotalAmt')::numeric * 100) is distinct from attempt.amount_cents::numeric
    or attempt.quickbooks_payment#>>'{CustomerRef,value}' is distinct from invoice.provider_payload#>>'{CustomerRef,value}'
    or not exists (
      select 1 from jsonb_array_elements(attempt.quickbooks_payment->'Line') line,
        jsonb_array_elements(line->'LinkedTxn') txn
      where txn->>'TxnId' = invoice.provider_invoice_id and txn->>'TxnType' = 'Invoice'
    ) then raise exception 'QuickBooks receipt does not match invoice'; end if;
  if schedule.remaining_invoices = 0 then
    raise exception 'Schedule already completed; manual reconciliation required';
  end if;
  remaining := case when schedule.remaining_invoices is null then null else schedule.remaining_invoices - 1 end;
  next_date := case when remaining = 0 then schedule.next_invoice_date
    when schedule.cadence = 'weekly' then schedule.next_invoice_date + 7
    when schedule.cadence = 'monthly' then (schedule.next_invoice_date + interval '1 month')::date
    when schedule.cadence = 'quarterly' then (schedule.next_invoice_date + interval '3 months')::date
    when schedule.cadence = 'annual' then (schedule.next_invoice_date + interval '1 year')::date
    else null end;
  if next_date is null then raise exception 'Unsupported billing cadence'; end if;
  update public.billing_invoices set billing_schedule_id = schedule.id, collection_provider = 'paypal',
    provider_payment_id = attempt.payment_id, provider_payment_status = 'recorded', status = 'paid',
    paid_at = attempt.paid_at, provider_payload = provider_payload || jsonb_build_object('externalPayment',attempt.quickbooks_payment),
    updated_at = now() where id = invoice.id;
  update public.billing_schedules set remaining_invoices = remaining, next_invoice_date = next_date,
    status = case when status = 'active' and remaining = 0 then 'completed' else status end,
    last_provider_sync_at = now(), updated_at = now() where id = schedule.id;
  update public.paypal_payment_reconciliations set state = 'finalized', finalized_at = now(), updated_at = now()
    where payment_id = p_payment_id;
  return jsonb_build_object('billing_schedule_id',schedule.id,'already_processed',false);
end;
$$;
revoke all on function public.finalize_paypal_reconciliation(text) from public, anon, authenticated;
grant execute on function public.finalize_paypal_reconciliation(text) to service_role;
