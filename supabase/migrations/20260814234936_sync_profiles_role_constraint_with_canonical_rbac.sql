-- 20260814234936_sync_profiles_role_constraint_with_canonical_rbac: record of the migration applied to production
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

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (
    role = ANY (ARRAY[
      'super_admin','admin','org_admin','advisor','staff','instructor','test_admin','proctor',
      'student','learner','user','delegate','grant_client','apprentice','barber_apprentice',
      'cosmetology_apprentice','sponsor','employer','recruiter','partner','host_shop','host_shop_admin',
      'workforce_partner','parent','creator','case_manager','workforce_board','workforce_board_admin',
      'program_holder','provider','provider_admin','mentor','guest'
    ]::text[])
  );
