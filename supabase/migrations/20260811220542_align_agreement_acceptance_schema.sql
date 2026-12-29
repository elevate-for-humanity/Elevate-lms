-- 20260811220542_align_agreement_acceptance_schema: record of the migration applied to production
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

alter type public.agreement_type add value if not exists 'ferpa';
alter type public.agreement_type add value if not exists 'participation';
alter type public.agreement_type add value if not exists 'media_release';
alter type public.agreement_type add value if not exists 'eula';
alter type public.agreement_type add value if not exists 'tos';
alter type public.agreement_type add value if not exists 'aup';
alter type public.agreement_type add value if not exists 'disclosures';
alter type public.agreement_type add value if not exists 'nda';
alter type public.agreement_type add value if not exists 'mou';

alter table public.license_agreement_acceptances
  add column if not exists auth_email text,
  add column if not exists signature_typed text,
  add column if not exists acceptance_context text,
  add column if not exists tenant_id uuid,
  add column if not exists program_id uuid,
  add column if not exists is_immutable boolean not null default true;
