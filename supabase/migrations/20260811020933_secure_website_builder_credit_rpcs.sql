-- 20260811020933_secure_website_builder_credit_rpcs: record of the migration applied to production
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

create or replace function public.ensure_app_trial_wallet(p_user_id uuid, p_app_slug text, p_trial_credits integer default 500)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_role text := auth.role();
begin
  if v_role is distinct from 'service_role' then
    if auth.uid() is null or auth.uid() <> p_user_id then
      raise exception 'not authorized';
    end if;
  end if;

  insert into public.user_app_credit_wallets (
    user_id, app_slug, balance, lifetime_granted, lifetime_used
  ) values (
    p_user_id, p_app_slug, greatest(p_trial_credits, 0), greatest(p_trial_credits, 0), 0
  )
  on conflict (user_id, app_slug) do nothing;

  select balance into v_balance
  from public.user_app_credit_wallets
  where user_id = p_user_id and app_slug = p_app_slug;

  return coalesce(v_balance, 0);
end;
$$;

create or replace function public.consume_app_credits(p_user_id uuid, p_app_slug text, p_operation text, p_cost integer)
returns table(success boolean, balance integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_next integer;
  v_role text := auth.role();
begin
  if v_role is distinct from 'service_role' then
    if auth.uid() is null or auth.uid() <> p_user_id then
      raise exception 'not authorized';
    end if;
  end if;

  if p_cost <= 0 then
    select w.balance into v_balance
    from public.user_app_credit_wallets w
    where w.user_id = p_user_id and w.app_slug = p_app_slug;
    return query select true, coalesce(v_balance, 0);
    return;
  end if;

  select w.balance into v_balance
  from public.user_app_credit_wallets w
  where w.user_id = p_user_id and w.app_slug = p_app_slug
  for update;

  if v_balance is null or v_balance < p_cost then
    return query select false, coalesce(v_balance, 0);
    return;
  end if;

  v_next := v_balance - p_cost;

  update public.user_app_credit_wallets
  set balance = v_next,
      lifetime_used = lifetime_used + p_cost,
      updated_at = now()
  where user_id = p_user_id and app_slug = p_app_slug;

  insert into public.user_app_credit_ledger (
    user_id, app_slug, operation, credits_delta, balance_after, source
  ) values (
    p_user_id, p_app_slug, p_operation, -p_cost, v_next, 'usage'
  );

  return query select true, v_next;
end;
$$;

revoke all on function public.ensure_app_trial_wallet(uuid, text, integer) from public, anon;
revoke all on function public.consume_app_credits(uuid, text, text, integer) from public, anon;
grant execute on function public.ensure_app_trial_wallet(uuid, text, integer) to authenticated, service_role;
grant execute on function public.consume_app_credits(uuid, text, text, integer) to authenticated, service_role;
