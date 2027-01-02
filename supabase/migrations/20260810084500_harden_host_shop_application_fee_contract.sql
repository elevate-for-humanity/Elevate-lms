alter table public.host_shop_applications
  add column if not exists application_fee_status text not null default 'not_required',
  add column if not exists application_fee_amount_cents integer,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists application_fee_paid_at timestamptz;

-- Replay guard (2027-01-02): the earlier twin
-- 20260810063834_harden_host_shop_application_fee_contract.sql (the
-- version production actually applied) already created this constraint,
-- so the unguarded ADD CONSTRAINT failed on preview replay with 42710.
-- The creation now runs only when the constraint is absent; the
-- original statement executes unchanged in that case.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'host_shop_applications_fee_status_check'
      and conrelid = 'public.host_shop_applications'::regclass
  ) then
    alter table public.host_shop_applications
      add constraint host_shop_applications_fee_status_check
      check (application_fee_status = any (array['not_required'::text,'pending'::text,'paid'::text,'refunded'::text,'failed'::text]));
  end if;
end $$;

-- Replay guard (2027-01-02): host_shop_applications.stripe_session_id
-- was renamed to provider_session_id and dropped by the Dec-31 Stripe
-- eradication (20261231050000), so against the production-shaped table
-- this index creation failed with 42703. It now runs only when the
-- column is present; where it is, the original statement executes
-- unchanged.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'host_shop_applications'
      and column_name = 'stripe_session_id'
  ) then
    create unique index if not exists host_shop_applications_stripe_session_uidx
      on public.host_shop_applications(stripe_session_id)
      where stripe_session_id is not null;
  end if;
end $$;

create unique index if not exists host_shop_applications_payment_intent_uidx
  on public.host_shop_applications(stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;
