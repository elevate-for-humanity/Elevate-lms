-- 20260913220819_unify_studio_document_context: record of the migration applied to production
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

-- Durable document context for the unified Admin AI Studio.
ALTER TABLE public.devstudio_documents
  ADD COLUMN IF NOT EXISTS extracted_text text,
  ADD COLUMN IF NOT EXISTS extraction_status text NOT NULL DEFAULT 'pending';

ALTER TABLE public.devstudio_documents
  DROP CONSTRAINT IF EXISTS devstudio_documents_extraction_status_check;

ALTER TABLE public.devstudio_documents
  ADD CONSTRAINT devstudio_documents_extraction_status_check
  CHECK (extraction_status IN ('pending', 'complete', 'unavailable', 'failed'));

CREATE INDEX IF NOT EXISTS devstudio_documents_extraction_status_idx
  ON public.devstudio_documents(extraction_status, created_at DESC);

COMMENT ON COLUMN public.devstudio_documents.extracted_text IS
  'Server-extracted document text used by Studio tasks through the durable document UUID.';

ALTER TABLE public.ai_tasks
  ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES public.studio_conversations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ai_tasks_conversation_id_created_at_idx
  ON public.ai_tasks(conversation_id, created_at DESC);

COMMENT ON COLUMN public.ai_tasks.conversation_id IS
  'Conversation timeline that owns this execution record in the unified Admin AI Studio.';
