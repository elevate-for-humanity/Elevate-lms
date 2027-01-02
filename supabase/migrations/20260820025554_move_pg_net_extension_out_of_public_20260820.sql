-- 20260820025554_move_pg_net_extension_out_of_public_20260820: record of the migration applied to production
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

-- Preserve historical pg_net responses before recreating this non-relocatable extension.
CREATE SCHEMA IF NOT EXISTS audit_private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA audit_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA audit_private TO service_role;

CREATE TABLE IF NOT EXISTS audit_private.pg_net_http_response_archive (
  archived_at timestamptz NOT NULL DEFAULT now(),
  id bigint,
  status_code integer,
  content_type text,
  headers jsonb,
  content text,
  timed_out boolean,
  error_msg text,
  created timestamptz NOT NULL
);

INSERT INTO audit_private.pg_net_http_response_archive
  (id,status_code,content_type,headers,content,timed_out,error_msg,created)
SELECT id,status_code,content_type,headers,content,timed_out,error_msg,created
FROM net._http_response;

-- There must be no pending request because dropping pg_net removes its transient queue.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM net.http_request_queue LIMIT 1) THEN
    RAISE EXCEPTION 'pg_net migration blocked: pending HTTP requests exist';
  END IF;
END $$;

DROP EXTENSION pg_net;
CREATE EXTENSION pg_net WITH SCHEMA extensions;
