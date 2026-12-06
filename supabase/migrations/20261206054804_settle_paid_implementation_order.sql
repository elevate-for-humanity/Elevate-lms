-- Each confirmed invoice is applied once, in the same transaction as its
-- order balance and (for deposits) the subsequent manual-invoice schedule.
create table public.implementation_payment_receipts (
  billing_invoice_id uuid primary key references public.billing_invoices(id),
  order_id uuid not null references public.implementation_orders(id),
  amount_cents bigint not null check (amount_cents > 0),
  paid_at timestamptz not null
);
alter table public.implementation_payment_receipts enable row level security;
revoke all on public.implementation_payment_receipts from public, anon, authenticated;
grant select, insert on public.implementation_payment_receipts to service_role;

create function public.settle_paid_implementation_order(p_billing_invoice_id uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  invoice public.billing_invoices%rowtype;
  purchase public.implementation_orders%rowtype;
  new_paid bigint;
begin
  select * into strict invoice from public.billing_invoices where id = p_billing_invoice_id for update;
  if invoice.status <> 'paid' or invoice.paid_at is null or invoice.provider <> 'quickbooks'
     or invoice.provider_invoice_id is null or upper(invoice.currency) <> 'USD'
     or invoice.fulfillment_type is null or invoice.fulfillment_type not in ('implementation_package','implementation_installment')
     or invoice.total_cents <= 0 then
    raise exception 'Verified paid implementation invoice required';
  end if;
  select * into strict purchase from public.implementation_orders
    where id = (invoice.fulfillment_payload->>'implementation_order_id')::uuid for update;
  if lower(invoice.customer_email) is distinct from lower(purchase.customer_email) or
     invoice.customer_external_key is distinct from 'implementation:' || lower(purchase.customer_email) or
     (invoice.fulfillment_payload->>'amount_cents')::bigint is distinct from invoice.total_cents then
    raise exception 'Implementation invoice differs from the order';
  end if;
  if exists (select 1 from public.implementation_payment_receipts r where r.billing_invoice_id = invoice.id and
             r.order_id = purchase.id and r.amount_cents = invoice.total_cents and r.paid_at = invoice.paid_at) then
    return purchase.id;
  end if;
  new_paid := purchase.amount_paid_cents + invoice.total_cents;
  if new_paid > purchase.package_total_cents then raise exception 'Payment exceeds the order balance'; end if;
  if invoice.fulfillment_type = 'implementation_package' then
    if purchase.status not in ('pending','payment_failed') or purchase.amount_paid_cents <> 0
       or invoice.idempotency_key <> 'implementation:' || purchase.id || ':' || purchase.payment_choice
       or purchase.checkout_amount_cents <> invoice.total_cents
       or invoice.fulfillment_payload->>'payment_choice' is distinct from purchase.payment_choice
       or (invoice.fulfillment_payload->>'package_total_cents')::bigint is distinct from purchase.package_total_cents
       or (purchase.provider_invoice_id is not null and purchase.provider_invoice_id <> invoice.provider_invoice_id) then
      raise exception 'Initial implementation payment differs from the purchase';
    end if;
    if purchase.payment_choice = 'deposit' then
      if purchase.installment_count <= 0 or purchase.installment_amount_cents <= 0
         or purchase.package_total_cents::bigint <> new_paid + purchase.installment_count::bigint * purchase.installment_amount_cents then
        raise exception 'Implementation installment terms do not equal the outstanding balance';
      end if;
      insert into public.billing_schedules(customer_external_key,customer_name,customer_email,canonical_product_key,
        product_name,provider,amount_cents,cadence,next_invoice_date,remaining_invoices,status,collection_mode,collection_provider,
        fulfillment_type,fulfillment_payload)
      values(invoice.customer_external_key,coalesce(purchase.customer_name,purchase.customer_email),purchase.customer_email,
        'implementation-balance-' || purchase.id, purchase.package_name || ' installment','quickbooks',
        purchase.installment_amount_cents,'monthly',((invoice.paid_at at time zone 'UTC')::date + interval '1 month')::date,
        purchase.installment_count,'active','manual_invoice','none','implementation_installment',
        jsonb_build_object('implementation_order_id',purchase.id));
    elsif new_paid <> purchase.package_total_cents then
      raise exception 'Full payment does not equal the package total';
    end if;
  else
    if purchase.status <> 'deposit_paid' or purchase.payment_choice <> 'deposit'
       or invoice.total_cents <> purchase.installment_amount_cents
       or purchase.installments_paid >= purchase.installment_count or not exists (
         select 1 from public.billing_schedules s where s.id = invoice.billing_schedule_id and
           s.provider = 'quickbooks' and s.customer_external_key = invoice.customer_external_key and
           s.canonical_product_key = 'implementation-balance-' || purchase.id and
           s.fulfillment_type = 'implementation_installment' and
           invoice.idempotency_key = 'schedule:' || s.id || ':' || to_char(invoice.due_at,'YYYY-MM-DD')
       ) then raise exception 'Installment does not match its verified purchase schedule'; end if;
  end if;
  insert into public.implementation_payment_receipts(billing_invoice_id,order_id,amount_cents,paid_at)
    values(invoice.id,purchase.id,invoice.total_cents,invoice.paid_at);
  update public.implementation_orders set
    status = case when new_paid = package_total_cents then 'paid_in_full' else 'deposit_paid' end,
    amount_paid_cents = new_paid, balance_due_cents = package_total_cents - new_paid,
    installments_paid = installments_paid + case when invoice.fulfillment_type = 'implementation_installment' then 1 else 0 end,
    billing_provider = 'quickbooks', provider_invoice_id = coalesce(provider_invoice_id,invoice.provider_invoice_id),
    paid_at = coalesce(paid_at,invoice.paid_at), updated_at = now() where id = purchase.id;
  return purchase.id;
end; $$;
revoke all on function public.settle_paid_implementation_order(uuid) from public, anon, authenticated;
grant execute on function public.settle_paid_implementation_order(uuid) to service_role;
