-- 20260818232536_shop_supervisor_identity_unique: record of the migration applied to production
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

create unique index if not exists shop_supervisors_shop_user_unique on public.shop_supervisors(shop_id,user_id) where user_id is not null;

insert into public.shop_supervisors(shop_id,user_id,name,email,is_active,created_at,updated_at)
select distinct ap.shop_id, ap.supervisor_user_id, p.full_name, p.email, true, now(), now()
from public.apprentice_placements ap
join public.profiles p on p.id=ap.supervisor_user_id
where ap.status='active'
  and ap.supervisor_user_id is not null
  and ap.shop_id is not null
  and not exists (
    select 1 from public.shop_supervisors ss
    where ss.shop_id=ap.shop_id and ss.user_id=ap.supervisor_user_id
  );
