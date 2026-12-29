-- 20261027124427_retain_completed_learner_mailbox_access: record of the migration applied to production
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

do $migration$ declare definition text; begin select pg_get_functiondef('public.communication_email_provision_learner(uuid)'::regprocedure) into definition; if position('e.status in (''active'',''enrolled'',''in_progress'')' in definition)>0 then execute replace(definition,'e.status in (''active'',''enrolled'',''in_progress'')','e.status in (''active'',''enrolled'',''in_progress'',''completed'')'); elsif position('e.status in (''active'',''enrolled'',''in_progress'',''completed'')' in definition)=0 then raise exception 'Unexpected learner mailbox provisioning definition; review before changing'; end if; end; $migration$; select public.communication_email_provision_learner(p.id) from public.profiles p where exists(select 1 from public.program_enrollments e where coalesce(e.user_id,e.student_id)=p.id and e.status='completed');
