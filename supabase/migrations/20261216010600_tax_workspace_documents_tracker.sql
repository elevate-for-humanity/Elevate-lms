-- Tax workspace completion (Elizabeth, 2026-12-12): secure document upload
-- metadata + return/refund tracker audit events.
--
-- Before this, the only tax "upload" was a W-2 image sent to OCR with the
-- extracted text in sessionStorage: the document itself was never stored,
-- listed, downloadable, or audited, and there was no return tracker.
-- Files live in the private tax-documents bucket (companion migration
-- 20261216010700); these tables hold metadata and the audit trail.
-- Tracker state itself lives in tax_returns.return_json.tracker so existing
-- returns derive their state from calculation/signature already saved.

CREATE TABLE IF NOT EXISTS public.tax_return_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_return_id uuid NOT NULL REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN (
    'w2', '1099', 'photo_id', 'prior_year_return',
    'deduction_record', 'credit_record', 'business_record', 'other'
  )),
  file_name text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp'
  )),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  storage_bucket text NOT NULL DEFAULT 'tax-documents',
  storage_path text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_return_documents_return_idx
  ON public.tax_return_documents (tax_return_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tax_return_documents_user_idx
  ON public.tax_return_documents (user_id, created_at DESC);

ALTER TABLE public.tax_return_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tax_return_documents_owner_select ON public.tax_return_documents;
CREATE POLICY tax_return_documents_owner_select
  ON public.tax_return_documents FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS tax_return_documents_owner_insert ON public.tax_return_documents;
CREATE POLICY tax_return_documents_owner_insert
  ON public.tax_return_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.tax_returns r
      WHERE r.id = tax_return_id
        AND r.created_by_user_id = (SELECT auth.uid())
        AND r.service_type = 'self_file'
    )
  );

DROP POLICY IF EXISTS tax_return_documents_owner_delete ON public.tax_return_documents;
CREATE POLICY tax_return_documents_owner_delete
  ON public.tax_return_documents FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Audit trail: document upload/download/delete, packet generation, and
-- taxpayer-reported tracker states. Append-only for the owner.
CREATE TABLE IF NOT EXISTS public.tax_return_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_return_id uuid NOT NULL REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'document_uploaded', 'document_downloaded', 'document_deleted',
    'packet_generated', 'tracker_state_reported'
  )),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- tax_return_events can already exist without tax_return_id (in
-- production it predates this migration with a different column set:
-- return_id / actor_user_id / event_data / ...). CREATE TABLE IF NOT
-- EXISTS above is then a no-op and the index below fails on the
-- missing column, so add the column first. No NOT NULL: the add must
-- also succeed on a populated table; on a fresh rebuild the CREATE
-- TABLE above already defined the column and this is a no-op.
ALTER TABLE public.tax_return_events
  ADD COLUMN IF NOT EXISTS tax_return_id uuid
  REFERENCES public.tax_returns(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS tax_return_events_return_idx
  ON public.tax_return_events (tax_return_id, created_at DESC);

ALTER TABLE public.tax_return_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tax_return_events_owner_select ON public.tax_return_events;
CREATE POLICY tax_return_events_owner_select
  ON public.tax_return_events FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS tax_return_events_owner_insert ON public.tax_return_events;
CREATE POLICY tax_return_events_owner_insert
  ON public.tax_return_events FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.tax_returns r
      WHERE r.id = tax_return_id
        AND r.created_by_user_id = (SELECT auth.uid())
        AND r.service_type = 'self_file'
    )
  );
