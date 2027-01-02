-- 20260922061540_communication_email_advisor_hardening: record of the migration applied to production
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

-- Close public RPC access to internal mailbox provisioning triggers and add the
-- foreign-key indexes identified by the Supabase database advisor.

revoke all on function public.communication_email_sync_user_trigger() from public, anon, authenticated;
revoke all on function public.communication_email_sync_program_holder_trigger() from public, anon, authenticated;
revoke all on function public.communication_email_sync_partner_trigger() from public, anon, authenticated;
revoke all on function public.communication_email_sync_shop_trigger() from public, anon, authenticated;

create index if not exists communication_email_mailbox_members_user_idx
  on public.communication_email_mailbox_members (user_id);
create index if not exists communication_email_mailboxes_tenant_idx
  on public.communication_email_mailboxes (tenant_id)
  where tenant_id is not null;
create index if not exists communication_email_mailboxes_created_by_idx
  on public.communication_email_mailboxes (created_by)
  where created_by is not null;
create index if not exists communication_email_messages_sent_by_idx
  on public.communication_email_messages (sent_by_user_id)
  where sent_by_user_id is not null;
create index if not exists communication_email_attachments_message_idx
  on public.communication_email_attachments (message_id);
create index if not exists communication_email_attachments_mailbox_idx
  on public.communication_email_attachments (mailbox_id);
create index if not exists communication_email_thread_reads_user_idx
  on public.communication_email_thread_reads (user_id);
