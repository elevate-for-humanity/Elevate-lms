-- A payment refresh and a webhook may race or disconnect after recording
-- payment. Persist the delivery obligation in the same transaction. Never
-- replay historical rows or reset attempts on an existing delivery.
create function public.queue_confirmed_program_payment()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'paid' then
    return new;
  end if;
  if new.paid_at is null or new.total_cents <= 0 or nullif(new.provider_invoice_id,'') is null then
    raise exception 'Confirmed program payment requires a timestamp, amount and provider invoice';
  end if;
  insert into public.billing_fulfillment_jobs (billing_invoice_id, fulfillment_type, payload)
    values (new.id, new.fulfillment_type, new.fulfillment_payload)
    on conflict (billing_invoice_id) do nothing;
  return new;
end;
$$;
revoke all on function public.queue_confirmed_program_payment() from public, anon, authenticated;
create trigger queue_confirmed_program_payment
after insert or update of status on public.billing_invoices
for each row when (new.provider = 'quickbooks' and new.status = 'paid'
                   and new.fulfillment_type = 'program_enrollment')
execute function public.queue_confirmed_program_payment();
