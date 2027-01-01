-- 20260810060119_route_individual_app_subscriptions_through_store_rpc: record of the migration applied to production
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

create or replace function public.upsert_store_subscription(
  p_user_id uuid,
  p_stripe_subscription_id text,
  p_stripe_customer_id text,
  p_stripe_price_id text,
  p_status text,
  p_cancel_at_period_end boolean,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_canceled_at timestamptz default null,
  p_ended_at timestamptz default null,
  p_trial_start timestamptz default null,
  p_trial_end timestamptz default null,
  p_metadata jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription_id uuid;
  v_product_id uuid;
  v_checkout_type text := coalesce(p_metadata ->> 'checkout_type', '');
  v_app_slug text := coalesce(p_metadata ->> 'app_slug', '');
  v_plan text := coalesce(p_metadata ->> 'plan_id', 'starter');
  v_app_status text;
  v_had_access boolean := false;
  v_has_access boolean := false;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  if p_status not in (
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  ) then
    raise exception 'Unsupported store subscription status: %', p_status;
  end if;

  if v_checkout_type = 'individual_app' then
    if v_app_slug not in ('website-builder','sam-gov','grants') then
      raise exception 'Unsupported individual app slug: %', v_app_slug;
    end if;
    if v_plan not in ('starter','professional','enterprise') then
      raise exception 'Unsupported individual app plan: %', v_plan;
    end if;

    select status in ('active','trial')
      into v_had_access
    from public.user_app_subscriptions
    where user_id = p_user_id and app_slug = v_app_slug;
    v_had_access := coalesce(v_had_access, false);

    v_app_status := case
      when p_status in ('active','trialing') then 'active'
      when p_status in ('past_due','unpaid','incomplete') then 'past_due'
      when p_status in ('canceled','incomplete_expired') then 'canceled'
      else 'inactive'
    end;
    v_has_access := v_app_status = 'active';

    insert into public.user_app_subscriptions (
      user_id, app_slug, plan, status,
      stripe_subscription_id, stripe_customer_id,
      current_period_start, current_period_end,
      trial_ends_at, updated_at
    ) values (
      p_user_id, v_app_slug, v_plan, v_app_status,
      p_stripe_subscription_id, p_stripe_customer_id,
      p_current_period_start, p_current_period_end,
      p_trial_end, now()
    )
    on conflict (user_id, app_slug)
    do update set
      plan = excluded.plan,
      status = excluded.status,
      stripe_subscription_id = excluded.stripe_subscription_id,
      stripe_customer_id = excluded.stripe_customer_id,
      current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end,
      trial_ends_at = coalesce(excluded.trial_ends_at, public.user_app_subscriptions.trial_ends_at),
      updated_at = now()
    returning id into v_subscription_id;

    perform public.enqueue_platform_event_v1(
      case
        when p_status in ('active','trialing') then 'billing.subscription_activated'
        when p_status in ('past_due','unpaid','incomplete') then 'billing.subscription_past_due'
        when p_status in ('canceled','incomplete_expired') then 'billing.subscription_canceled'
        else 'billing.subscription_updated'
      end,
      'billing',
      'db.rpc.upsert_store_subscription',
      'individual_app_subscription',
      p_stripe_subscription_id,
      p_user_id,
      null,
      p_stripe_subscription_id,
      'billing:individual-app:' || p_stripe_subscription_id || ':' || p_status || ':' || coalesce(p_current_period_end::text,'none'),
      jsonb_build_object(
        'app_slug', v_app_slug,
        'plan', v_plan,
        'status', v_app_status,
        'stripe_status', p_status,
        'stripe_price_id', p_stripe_price_id,
        'current_period_end', p_current_period_end
      )
    );

    perform public.enqueue_platform_event_v1(
      case when v_has_access then 'entitlement.granted' else 'entitlement.revoked' end,
      'entitlement',
      'db.rpc.upsert_store_subscription',
      'individual_app',
      v_app_slug,
      p_user_id,
      null,
      p_stripe_subscription_id,
      'entitlement:individual-app:' || p_stripe_subscription_id || ':' || p_status || ':' || coalesce(p_current_period_end::text,'none'),
      jsonb_build_object('app_slug', v_app_slug, 'plan', v_plan, 'status', v_app_status)
    );

    if v_has_access and not v_had_access then
      perform public.enqueue_platform_event_v1(
        'provisioning.requested',
        'provisioning',
        'db.rpc.upsert_store_subscription',
        'individual_app',
        v_app_slug,
        p_user_id,
        null,
        p_stripe_subscription_id,
        'provisioning:individual-app:' || p_stripe_subscription_id,
        jsonb_build_object(
          'kind', v_app_slug || '_workspace',
          'app_slug', v_app_slug,
          'plan', v_plan
        )
      );
    end if;

    return jsonb_build_object(
      'success', true,
      'subscription_id', v_subscription_id,
      'subscription_type', 'individual_app'
    );
  end if;

  select sp.store_product_id
  into v_product_id
  from public.store_prices sp
  where sp.stripe_price_id = p_stripe_price_id
    and sp.is_active = true
  limit 1;

  if v_product_id is null then
    raise exception 'Active store price not found';
  end if;

  insert into public.store_subscriptions (
    user_id,
    stripe_subscription_id,
    stripe_customer_id,
    stripe_price_id,
    store_product_id,
    status,
    cancel_at_period_end,
    current_period_start,
    current_period_end,
    canceled_at,
    ended_at,
    trial_start,
    trial_end,
    metadata,
    updated_at
  ) values (
    p_user_id,
    p_stripe_subscription_id,
    p_stripe_customer_id,
    p_stripe_price_id,
    v_product_id,
    p_status,
    p_cancel_at_period_end,
    p_current_period_start,
    p_current_period_end,
    p_canceled_at,
    p_ended_at,
    p_trial_start,
    p_trial_end,
    coalesce(p_metadata, '{}'::jsonb),
    now()
  )
  on conflict (stripe_subscription_id) where stripe_subscription_id is not null
  do update set
    user_id = excluded.user_id,
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_price_id = excluded.stripe_price_id,
    store_product_id = excluded.store_product_id,
    status = excluded.status,
    cancel_at_period_end = excluded.cancel_at_period_end,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    canceled_at = excluded.canceled_at,
    ended_at = excluded.ended_at,
    trial_start = excluded.trial_start,
    trial_end = excluded.trial_end,
    metadata = excluded.metadata,
    updated_at = now()
  returning id into v_subscription_id;

  return jsonb_build_object(
    'success', true,
    'subscription_id', v_subscription_id,
    'subscription_type', 'store'
  );
end;
$$;
