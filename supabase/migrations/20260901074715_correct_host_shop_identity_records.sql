-- 20260901074715_correct_host_shop_identity_records: record of the migration applied to production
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

-- Correct production Host Shop identity records without deleting commerce data.
update public.host_shop_partnerships set status='cancelled',portal_access_enabled=false,updated_at=now() where partner_id='258308b6-1abc-4d8f-bbde-71a93f245fc7';
update public.shops set active=false,updated_at=now() where partner_id='258308b6-1abc-4d8f-bbde-71a93f245fc7';
update public.partner_users set status='inactive' where partner_id='258308b6-1abc-4d8f-bbde-71a93f245fc7';
update public.partners set status='inactive',is_active=false,account_status='suspended',onboarding_completed=false,documents_verified=false,updated_at=now() where id='258308b6-1abc-4d8f-bbde-71a93f245fc7';
update public.host_shop_partnerships set status='cancelled',portal_access_enabled=false,updated_at=now() where partner_id='34912828-69ef-4bf6-b826-636875ae1ab6';
update public.shops set active=false,updated_at=now() where partner_id='34912828-69ef-4bf6-b826-636875ae1ab6';
update public.partner_users set status='inactive' where partner_id='34912828-69ef-4bf6-b826-636875ae1ab6';
update public.partners set partner_type=null,type=null,program_type=null,programs='[]'::jsonb,onboarding_completed=false,documents_verified=false,updated_at=now() where id='34912828-69ef-4bf6-b826-636875ae1ab6';
insert into public.partner_users(user_id,partner_id,role,status)
select pr.id,p.id,'partner_admin','active' from public.partners p join public.profiles pr on lower(pr.email)=lower(p.contact_email)
where p.name='Mesmerized by Beauty Cosmetology Academy' and lower(pr.email)='mesmerizedbybeautyl@yahoo.com'
on conflict(user_id,partner_id) do update set role=excluded.role,status=excluded.status;
update public.shops s set owner_id=pr.id,updated_at=now() from public.partners p join public.profiles pr on lower(pr.email)=lower(p.contact_email)
where s.partner_id=p.id and p.name='Mesmerized by Beauty Cosmetology Academy' and lower(pr.email)='mesmerizedbybeautyl@yahoo.com';
update public.host_shop_partnerships h set owner_id=pr.id,updated_at=now() from public.partners p join public.profiles pr on lower(pr.email)=lower(p.contact_email)
where h.partner_id=p.id and p.name='Mesmerized by Beauty Cosmetology Academy' and lower(pr.email)='mesmerizedbybeautyl@yahoo.com';
