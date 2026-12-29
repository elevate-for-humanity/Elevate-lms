-- 20260924124130_phone_routing_and_sms_alerts: record of the migration applied to production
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

alter table public.notification_preferences add column if not exists sms_missed_calls boolean not null default false;
with system as (select id from public.phone_systems where tenant_id is null order by created_at limit 1),
workspace as (select w.id,w.phone_system_id from public.communication_workspaces w join system s on s.id=w.phone_system_id order by w.created_at limit 1),
routes as (select e.extension,e.destination_id,w.phone_system_id from public.communication_extensions e join workspace w on w.id=e.workspace_id where e.enabled=true and e.destination_id is not null),
desired(extension,digit,label) as (values ('100',0,'Administration'),('101',1,'Technology Programs'),('102',2,'HVAC Certification'),('103',3,'Life Coach and Peer Support'),('104',4,'Business and Bookkeeping'),('105',5,'Beauty, Barber, and Cosmetology'),('106',6,'CDL Training'),('107',7,'Healthcare Programs'))
insert into public.phone_menu_options(phone_system_id,digit,label,destination_id,position,enabled)
select r.phone_system_id,d.digit,d.label,r.destination_id,d.digit,true from desired d join routes r on r.extension=d.extension
on conflict (phone_system_id,digit) do update set label=excluded.label,destination_id=excluded.destination_id,position=excluded.position,enabled=true,updated_at=now();
update public.communication_extensions set admin_external_fallback=false,external_fallback_number=null,updated_at=now() where workspace_id in (select id from public.communication_workspaces where phone_system_id in (select id from public.phone_systems where tenant_id is null));
