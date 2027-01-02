-- 20260822034250_open_badges_signing_key_rpc: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.get_open_badges_signing_key()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  secret_value TEXT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required';
  END IF;

  SELECT decrypted_secret
    INTO secret_value
  FROM vault.decrypted_secrets
  WHERE name = 'open_badges_ed25519_secret_multibase'
  ORDER BY created_at DESC
  LIMIT 1;

  IF secret_value IS NULL THEN
    RAISE EXCEPTION 'Open Badges signing key is not configured';
  END IF;

  RETURN secret_value;
END;
$$;

REVOKE ALL ON FUNCTION public.get_open_badges_signing_key() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_open_badges_signing_key() FROM anon;
REVOKE ALL ON FUNCTION public.get_open_badges_signing_key() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_open_badges_signing_key() TO service_role;
