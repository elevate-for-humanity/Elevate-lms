-- 20260906201442_connect_learner_stripe_identity: record of the migration applied to production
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

alter table public.id_verifications
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists stripe_verification_session_id text,
  add column if not exists provider text,
  add column if not exists verified_by uuid references auth.users(id) on delete set null,
  add column if not exists metadata jsonb not null default '{}'::jsonb;
create unique index if not exists id_verifications_stripe_session_uidx
  on public.id_verifications(stripe_verification_session_id)
  where stripe_verification_session_id is not null;
create index if not exists id_verifications_user_created_idx
  on public.id_verifications(user_id, created_at desc)
  where user_id is not null;
comment on column public.id_verifications.metadata is
  'Non-biometric provider outcome metadata. Never store ID images, selfie images, or biometric templates here.';
