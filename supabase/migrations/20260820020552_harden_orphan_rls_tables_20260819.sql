-- 20260820020552_harden_orphan_rls_tables_20260819: record of the migration applied to production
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

-- Government/enterprise hardening: give every RLS-enabled orphan table an explicit least-privilege policy.
-- Service-role operations bypass RLS; authenticated access is limited to ownership or trusted staff helpers.

create policy "ai_operator_memory_owner_read" on public.ai_operator_memory
for select to authenticated
using (created_by = auth.uid() or public.is_platform_operator());
create policy "ai_operator_memory_owner_insert" on public.ai_operator_memory
for insert to authenticated
with check (created_by = auth.uid() or public.is_platform_operator());
create policy "ai_operator_memory_owner_update" on public.ai_operator_memory
for update to authenticated
using (created_by = auth.uid() or public.is_platform_operator())
with check (created_by = auth.uid() or public.is_platform_operator());
create policy "ai_operator_memory_owner_delete" on public.ai_operator_memory
for delete to authenticated
using (created_by = auth.uid() or public.is_platform_operator());

create policy "communications_participant_read" on public.communications
for select to authenticated
using (sender_id = auth.uid() or recipient_id = auth.uid() or public.is_staff());
create policy "communications_sender_insert" on public.communications
for insert to authenticated
with check (sender_id = auth.uid() or public.is_staff());
create policy "communications_participant_update" on public.communications
for update to authenticated
using (sender_id = auth.uid() or recipient_id = auth.uid() or public.is_staff())
with check (sender_id = auth.uid() or recipient_id = auth.uid() or public.is_staff());

create policy "coupon_redemptions_owner_read" on public.coupon_redemptions
for select to authenticated
using (user_id = auth.uid() or public.is_staff());

create policy "dev_studio_conversations_owner_all" on public.dev_studio_conversations
for all to authenticated
using (user_id = auth.uid() or public.is_platform_operator())
with check (user_id = auth.uid() or public.is_platform_operator());

create policy "platform_knowledge_operator_read" on public.platform_knowledge_chunks
for select to authenticated
using (public.is_platform_operator());
create policy "platform_knowledge_operator_write" on public.platform_knowledge_chunks
for all to authenticated
using (public.is_platform_operator())
with check (public.is_platform_operator());

create policy "platform_snapshots_operator_read" on public.platform_state_snapshots
for select to authenticated
using (public.is_platform_operator());
create policy "platform_snapshots_operator_write" on public.platform_state_snapshots
for all to authenticated
using (public.is_platform_operator())
with check (public.is_platform_operator());

create policy "wage_obligations_staff_read" on public.apprenticeship_wage_obligations
for select to authenticated
using (public.is_staff());
create policy "wage_obligations_staff_write" on public.apprenticeship_wage_obligations
for all to authenticated
using (public.is_staff())
with check (public.is_staff());
