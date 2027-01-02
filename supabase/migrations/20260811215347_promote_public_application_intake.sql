-- 20260811215347_promote_public_application_intake: record of the migration applied to production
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

create or replace function public.promote_public_application_intake_v1()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_destination_id uuid;
begin
  if new.status <> 'received' then
    return new;
  end if;

  if new.application_type = 'employer' then
    insert into public.employer_applications (tenant_id,company_name,contact_name,email,phone,status,data,intake,state)
    values (new.resolved_tenant_id,nullif(trim(new.payload->>'company_name'),''),nullif(trim(new.payload->>'contact_name'),''),lower(nullif(trim(new.payload->>'email'),'')),nullif(trim(new.payload->>'phone'),''),'pending',new.payload,new.payload,'submitted')
    returning id into v_destination_id;
    update public.application_intake set status='processed',processed_at=now(),destination_table='employer_applications',destination_id=v_destination_id,error=null where id=new.id;

  elsif new.application_type = 'staff' then
    insert into public.staff_applications (tenant_id,full_name,email,phone,position,status,data)
    values (new.resolved_tenant_id,coalesce(nullif(trim(new.payload->>'full_name'),''),trim(concat_ws(' ',new.payload->>'first_name',new.payload->>'last_name'))),lower(nullif(trim(new.payload->>'email'),'')),nullif(trim(new.payload->>'phone'),''),nullif(trim(new.payload->>'position'),''),'pending',new.payload)
    returning id into v_destination_id;
    update public.application_intake set status='processed',processed_at=now(),destination_table='staff_applications',destination_id=v_destination_id,error=null where id=new.id;

  elsif new.application_type = 'program_holder' then
    insert into public.program_holder_applications (tenant_id,organization_name,contact_name,email,phone,status,data)
    values (new.resolved_tenant_id,nullif(trim(new.payload->>'organization_name'),''),nullif(trim(new.payload->>'contact_name'),''),lower(nullif(trim(new.payload->>'email'),'')),nullif(trim(new.payload->>'phone'),''),'pending',new.payload)
    returning id into v_destination_id;
    update public.application_intake set status='processed',processed_at=now(),destination_table='program_holder_applications',destination_id=v_destination_id,error=null where id=new.id;
  end if;

  return new;
end;
$$;

revoke all on function public.promote_public_application_intake_v1() from public;
grant execute on function public.promote_public_application_intake_v1() to service_role;

drop trigger if exists trg_promote_public_application_intake_v1 on public.application_intake;
create trigger trg_promote_public_application_intake_v1
after insert on public.application_intake
for each row
when (new.status = 'received')
execute function public.promote_public_application_intake_v1();

comment on function public.promote_public_application_intake_v1()
is 'Synchronously promotes Employer, Staff, and Program Holder public intake rows into canonical Admin review tables and marks intake processed.';
