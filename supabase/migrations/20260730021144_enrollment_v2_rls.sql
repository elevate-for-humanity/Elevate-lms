-- 20260730021144_enrollment_v2_rls: record of the migration applied to production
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


-- RLS for enrollment_v2 tables
-- Uses Supabase auth.uid() for auth checks

ALTER TABLE enrollment_v2_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_v2_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_v2_binder_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_v2_audit_log ENABLE ROW LEVEL SECURITY;

-- enrollment_v2_applications RLS
CREATE POLICY "ev2_applications_select_student" ON enrollment_v2_applications
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND profile_id IN (SELECT id FROM profiles WHERE email = (SELECT email FROM auth.users WHERE id = auth.uid()))
  );

CREATE POLICY "ev2_applications_select_admin" ON enrollment_v2_applications
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM profiles WHERE profiles.id = enrollment_v2_applications.profile_id
      AND profiles.role IN ('admin', 'super_admin', 'enrollment_staff', 'admissions')
    )
  );

CREATE POLICY "ev2_applications_insert" ON enrollment_v2_applications
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "ev2_applications_update_student" ON enrollment_v2_applications
  FOR UPDATE USING (
    auth.uid() IS NOT NULL AND profile_id IN (SELECT id FROM profiles WHERE email = (SELECT email FROM auth.users WHERE id = auth.uid()))
  );

CREATE POLICY "ev2_applications_update_admin" ON enrollment_v2_applications
  FOR UPDATE USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM profiles WHERE profiles.id = enrollment_v2_applications.profile_id
      AND profiles.role IN ('admin', 'super_admin', 'enrollment_staff', 'admissions')
    )
  );

-- enrollment_v2_binder_documents RLS
CREATE POLICY "ev2_binder_docs_select_student" ON enrollment_v2_binder_documents
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND application_id IN (
      SELECT id FROM enrollment_v2_applications
      WHERE profile_id IN (SELECT id FROM profiles WHERE email = (SELECT email FROM auth.users WHERE id = auth.uid()))
    )
  );

CREATE POLICY "ev2_binder_docs_select_admin" ON enrollment_v2_binder_documents
  FOR SELECT USING (auth.uid() IS NOT NULL);

CREATE POLICY "ev2_binder_docs_insert" ON enrollment_v2_binder_documents
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "ev2_binder_docs_update" ON enrollment_v2_binder_documents
  FOR UPDATE USING (auth.uid() IS NOT NULL);

-- enrollment_v2_agreements RLS - allow all authenticated to read their own
CREATE POLICY "ev2_agreements_select_student" ON enrollment_v2_agreements
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND application_id IN (
      SELECT id FROM enrollment_v2_applications
      WHERE profile_id IN (SELECT id FROM profiles WHERE email = (SELECT email FROM auth.users WHERE id = auth.uid()))
    )
  );

CREATE POLICY "ev2_agreements_select_admin" ON enrollment_v2_agreements
  FOR SELECT USING (auth.uid() IS NOT NULL);

CREATE POLICY "ev2_agreements_insert" ON enrollment_v2_agreements
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "ev2_agreements_update" ON enrollment_v2_agreements
  FOR UPDATE USING (auth.uid() IS NOT NULL);

-- enrollment_v2_audit_log RLS - read only for staff/admin
CREATE POLICY "ev2_audit_select" ON enrollment_v2_audit_log
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM profiles WHERE profiles.id = enrollment_v2_audit_log.actor_id
      AND profiles.role IN ('admin', 'super_admin', 'enrollment_staff', 'admissions')
    )
  );

CREATE POLICY "ev2_audit_insert" ON enrollment_v2_audit_log
  FOR INSERT WITH CHECK (true);
