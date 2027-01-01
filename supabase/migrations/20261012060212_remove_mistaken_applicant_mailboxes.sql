-- 20261012060212_remove_mistaken_applicant_mailboxes: record of the migration applied to production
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

-- Remove the mistaken batch's personal mailboxes for non-enrolled accounts.
-- The enrollment checks define the scope; message checks prevent accidental loss.
delete from public.communication_email_mailboxes m using public.profiles p
where m.owner_user_id=p.id and m.mailbox_kind='individual' and m.active=false
and m.created_at>='2026-10-12T04:38:14Z'
and p.role in ('applicant','student','learner','apprentice','barber_apprentice','cosmetology_apprentice')
and not exists(select 1 from public.apprentices a where a.user_id=p.id and a.status='active')
and not exists(select 1 from public.program_enrollments e where coalesce(e.user_id,e.student_id)=p.id and e.status in ('active','enrolled','in_progress'))
and not exists(select 1 from public.user_roles ur left join public.roles r on r.id::text=ur.role_id::text where ur.user_id=p.id and coalesce(r.name,ur.role) in ('admin','super_admin','staff','instructor','program_holder','host_shop','site_coordinator'))
and not exists(select 1 from public.communication_email_messages x where x.mailbox_id=m.id)
and not exists(select 1 from public.communication_email_threads x where x.mailbox_id=m.id)
and not exists(select 1 from public.communication_email_attachments x where x.mailbox_id=m.id);
