-- 20261221161535_align_confirmed_notification_read_status: record of the migration applied to production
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

set local lock_timeout='3s';
create function public.align_notification_read_status() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.read is true and new.read_at is not null and new.status='unread' then
   new.status:='read';
 elsif tg_op='UPDATE' and old.read is true and new.read is false and new.status='read' and new.read_at is null then
   new.status:='unread';
 end if;
 return new;
end; $$;
revoke all on function public.align_notification_read_status() from public,anon,authenticated;
create trigger align_notification_read_status before insert or update of read, read_at,status on public.notifications for each row execute function public.align_notification_read_status();
update public.notifications n set status='read' where n.read is true and n.read_at is not null and n.status='unread';
