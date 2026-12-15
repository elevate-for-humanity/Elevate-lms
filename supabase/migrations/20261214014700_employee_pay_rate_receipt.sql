-- No existing compensation or payout data is rewritten on installation.
create or replace function public.save_employee_pay_rate(
  p_actor uuid, p_employee uuid, p_cents bigint, p_type text,
  p_effective date, p_method text, p_provider text, p_notes text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  target public.employees%rowtype;
  receipt public.pay_rate_history%rowtype;
begin
  if p_cents is null or p_cents not between 1 and 9999999999 or p_effective is null
    or p_effective > current_date or p_type is null or p_type not in ('hourly','salary','contractor')
    or p_method not in ('direct_deposit','payroll_card','check','zelle')
    or p_provider not in ('QuickBooks Payroll','Gusto','ADP','Paychex','Elevate In-House','Other')
    or length(p_notes) > 2000 then
    raise exception 'Invalid pay rate' using errcode='22023';
  end if;
  select * into target from public.employees where id=p_employee for update;
  if not found or not exists (
    select 1 from public.profiles a where a.id=p_actor
      and (a.role='super_admin' or (a.role='admin' and a.tenant_id is not distinct from target.tenant_id))
  ) then raise exception 'Not permitted' using errcode='42501'; end if;
  if target.user_id is null and (p_method is not null or p_provider is not null) then
    raise exception 'Link an employee account before changing payout settings' using errcode='22023';
  end if;
  update public.employees set pay_rate_cents=p_cents, pay_type=p_type,
    effective_date=p_effective,updated_at=now() where id=target.id;
  if target.user_id is not null then
    insert into public.payroll_profiles as p (user_id,rate,payment_type,payout_method,payroll_provider)
    values (target.user_id,p_cents/100.0,p_type,p_method,p_provider)
    on conflict (user_id) do update set rate=excluded.rate,payment_type=excluded.payment_type,
      payout_method=coalesce(excluded.payout_method,p.payout_method),
      payroll_provider=coalesce(excluded.payroll_provider,p.payroll_provider),updated_at=now();
  end if;
  insert into public.pay_rate_history(employee_id,rate,payment_type,payout_method,effective_date,set_by,notes)
  values (target.id,p_cents/100.0,p_type,p_method,p_effective,p_actor,p_notes) returning * into strict receipt;
  return to_jsonb(receipt);
end $$;
revoke all on function public.save_employee_pay_rate(uuid,uuid,bigint,text,date,text,text,text) from public,anon,authenticated;
grant execute on function public.save_employee_pay_rate(uuid,uuid,bigint,text,date,text,text,text) to service_role;
