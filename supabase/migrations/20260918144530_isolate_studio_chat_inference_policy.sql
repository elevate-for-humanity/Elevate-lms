-- 20260918144530_isolate_studio_chat_inference_policy: record of the migration applied to production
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

insert into public.paid_inference_policies (tenant_id, enabled, paused, daily_limit_micros, monthly_limit_micros, per_request_limit_micros, max_active_requests, approval_threshold_micros, currency, updated_by, updated_at, scope_key)
values (null, true, false, 5000000, 50000000, 100000, 10, 100000, 'USD', null, now(), 'studio-chat')
on conflict (scope_key) do update set enabled = excluded.enabled, paused = excluded.paused, daily_limit_micros = excluded.daily_limit_micros, monthly_limit_micros = excluded.monthly_limit_micros, per_request_limit_micros = excluded.per_request_limit_micros, max_active_requests = excluded.max_active_requests, approval_threshold_micros = excluded.approval_threshold_micros, currency = excluded.currency, updated_at = now();
