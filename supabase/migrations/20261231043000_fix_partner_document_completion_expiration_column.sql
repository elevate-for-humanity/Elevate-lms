-- Fix check_partner_document_completion: the production body (the original
-- 20260124000001 definition, still live) tests document expiry against
-- doc.expires_at, a column that does not exist on partner_documents — the
-- table's expiry column is expiration_date (timestamptz). Every call failed
-- with Postgres 42703 (column doc.expires_at does not exist), which broke
-- partner document inserts/acceptance in production: the
-- trigger_auto_activate_partner trigger calls this function on document
-- acceptance, and the host-shop staff-review path calls it as well
-- (found by the Dec 30, 2026 cross-shop isolation verification).
-- This migration replaces the function with the identical logic, with the
-- expiry predicate corrected to doc.expiration_date. Nothing else changes:
-- same signature, same return, SECURITY DEFINER, existing grants preserved
-- by CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.check_partner_document_completion(p_partner_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_state VARCHAR(50);
  v_programs TEXT[];
  v_missing_count INTEGER;
BEGIN
  -- Get partner's state
  SELECT state INTO v_state FROM partners WHERE id = p_partner_id;

  -- Get partner's programs
  SELECT ARRAY_AGG(program_id) INTO v_programs
  FROM partner_program_access
  WHERE partner_id = p_partner_id AND revoked_at IS NULL;

  -- Count missing required documents
  SELECT COUNT(*) INTO v_missing_count
  FROM partner_document_requirements req
  WHERE (req.state = v_state OR req.state = 'ALL')
    AND (req.program_id = ANY(v_programs) OR req.program_id = 'ALL')
    AND req.is_required = true
    AND NOT EXISTS (
      SELECT 1 FROM partner_documents doc
      WHERE doc.partner_id = p_partner_id
        AND doc.document_type = req.document_type
        AND doc.status = 'accepted'
        AND (doc.expiration_date IS NULL OR doc.expiration_date > CURRENT_DATE)
    );

  RETURN v_missing_count = 0;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
