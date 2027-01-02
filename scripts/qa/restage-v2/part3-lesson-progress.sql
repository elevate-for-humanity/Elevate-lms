BEGIN;
-- ===========================================================================
-- PART B' — public.lesson_progress, FULL PRODUCTION FORM
-- Source P2: supabase/migrations/20261228170000_record_lesson_progress_
-- production_definition.sql. The table, its constraints, indexes, RLS
-- flags, policies and triggers below are P2's recorded production
-- definition, restated with the guard adaptations flagged inline.
--
-- Every foreign-key target — public.program_enrollments,
-- public.programs, public.tenants, public.profiles — is staged in QA,
-- so all seven constraints land unconditionally (pg_constraint
-- guards only, exactly as in P2). Production's column ordinals have
-- gaps (no columns at positions 16 and 21 — columns dropped in the
-- table's history); the CREATE below lists the surviving 21 columns
-- in production ordinal order, as P2 records them.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  lesson_id uuid NOT NULL,
  course_id uuid NOT NULL,
  completed boolean DEFAULT false,
  completed_at timestamptz,
  time_spent_seconds integer DEFAULT 0,
  last_position_seconds integer DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  enrollment_id uuid NOT NULL,
  tenant_id uuid,
  course_slug text,
  progress_percent integer DEFAULT 0,
  last_position text,
  engagement_verified boolean DEFAULT false,
  engagement_verified_by uuid,
  engagement_verified_at timestamptz,
  program_id uuid,
  last_watched timestamptz,
  progress_seconds numeric
);

-- Constraints (the primary key is declared inline above; the remaining
-- 6 of production's 7 constraints are added here, each guarded,
-- verbatim from P2).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_enrollment_fk') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_enrollment_fk FOREIGN KEY (enrollment_id) REFERENCES public.program_enrollments(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_program_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_lesson_id_key') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_lesson_id_key UNIQUE (user_id, lesson_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_not_null') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_not_null CHECK ((tenant_id IS NOT NULL));
  END IF;
END $$;

-- Indexes (10 standalone, verbatim from P2; the primary key index is
-- created by the inline primary key above).
CREATE INDEX IF NOT EXISTS idx_lesson_progress_course_id ON public.lesson_progress USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_lesson_id ON public.lesson_progress USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_progress_percent ON public.lesson_progress USING btree (progress_percent);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_completed ON public.lesson_progress USING btree (user_id, completed);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_course ON public.lesson_progress USING btree (user_id, course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_id ON public.lesson_progress USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_lesson ON public.lesson_progress USING btree (user_id, lesson_id);
CREATE INDEX IF NOT EXISTS idx_progress_course_created ON public.lesson_progress USING btree (course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_progress_course_engaged ON public.lesson_progress USING btree (course_id, engagement_verified) WHERE (engagement_verified IS TRUE);
CREATE INDEX IF NOT EXISTS idx_progress_user_status ON public.lesson_progress USING btree (user_id, completed, created_at DESC);

-- Row level security: enabled and FORCED in production (P2).
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_progress FORCE ROW LEVEL SECURITY;

-- Policies (20 in production, restated verbatim from P2's pg_policies
-- transcription). Nine land on this run — they reference only
-- auth.uid() or the staged
-- security_private.privileged_session_mfa_satisfied() — and are stated
-- plainly below. Eleven are DEPENDENCY-GUARDED on the rpc_private
-- tenant/admin helpers, is_instructor(), or the apprentice tables,
-- none of which is staged in QA; each DO block names its missing
-- dependency and runs P2's verbatim DROP + CREATE pair via EXECUTE
-- only when the guard passes. Guard-skipped today, they land
-- automatically on a later run once their dependencies are staged.
DROP POLICY IF EXISTS "Users can insert own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can insert own lesson progress" ON public.lesson_progress
  FOR INSERT TO public
  WITH CHECK (((SELECT auth.uid()) = user_id));

DROP POLICY IF EXISTS "Users can update own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can update own lesson progress" ON public.lesson_progress
  FOR UPDATE TO public
  USING (((SELECT auth.uid()) = user_id));

DROP POLICY IF EXISTS "Users can view own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can view own lesson progress" ON public.lesson_progress
  FOR SELECT TO public
  USING (((SELECT auth.uid()) = user_id));

-- DEPENDENCY-GUARDED: calls rpc_private.is_super_admin(),
-- rpc_private.is_admin() and rpc_private.get_current_tenant_id() —
-- none is staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_delete ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: same three rpc_private helpers — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls is_instructor() (unqualified in
-- production's policy text; guarded here on the public-schema
-- function of that name) — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'is_instructor') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_read ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (is_instructor())
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: same three rpc_private helpers — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lesson_progress_own ON public.lesson_progress;
CREATE POLICY lesson_progress_own ON public.lesson_progress
  FOR ALL TO authenticated
  USING ((user_id = auth.uid()))
  WITH CHECK ((user_id = auth.uid()));

-- DEPENDENCY-GUARDED: calls rpc_private.get_current_tenant_id() and
-- reads public.apprentice_placements and public.apprentices — none is
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id')
     AND to_regclass('public.apprentice_placements') IS NOT NULL
     AND to_regclass('public.apprentices') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_partner_read ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_partner_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (((tenant_id = rpc_private.get_current_tenant_id()) AND (EXISTS (SELECT 1 FROM ((apprentice_placements ap JOIN apprentices a ON (a.id = ap.apprentice_id)) JOIN profiles p ON (p.id = a.user_id)) WHERE ((p.id = (SELECT auth.uid())) AND (ap.tenant_id = lesson_progress.tenant_id) AND (ap.status = ANY (ARRAY['active'::text, 'interviewing'::text, 'offered'::text, 'placed'::text, 'hired'::text]))))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.is_admin() and
-- rpc_private.get_current_tenant_id() — neither is staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_admin_select ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lp_owner_delete ON public.lesson_progress;
CREATE POLICY lp_owner_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((user_id = (SELECT auth.uid())));

-- DEPENDENCY-GUARDED: its WITH CHECK calls
-- rpc_private.get_current_tenant_id() — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_owner_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_owner_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK (((user_id = (SELECT auth.uid())) AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lp_owner_select ON public.lesson_progress;
CREATE POLICY lp_owner_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((user_id = (SELECT auth.uid())));

-- DEPENDENCY-GUARDED: its WITH CHECK calls
-- rpc_private.get_current_tenant_id() — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_owner_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_owner_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = (SELECT auth.uid())))
  WITH CHECK (((user_id = (SELECT auth.uid())) AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.is_super_admin() — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_super_admin_select ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_super_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (rpc_private.is_super_admin())
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.paced_lesson_access() — not
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'paced_lesson_access') THEN
    EXECUTE 'DROP POLICY IF EXISTS paced_progress_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY paced_progress_insert ON public.lesson_progress
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.paced_lesson_access() — not
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'paced_lesson_access') THEN
    EXECUTE 'DROP POLICY IF EXISTS paced_progress_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY paced_progress_update ON public.lesson_progress
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
  WITH CHECK (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS require_privileged_aal2 ON public.lesson_progress;
CREATE POLICY require_privileged_aal2 ON public.lesson_progress
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS students_update_own_progress ON public.lesson_progress;
CREATE POLICY students_update_own_progress ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS students_write_own_progress ON public.lesson_progress;
CREATE POLICY students_write_own_progress ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((user_id = (SELECT auth.uid())));

-- Triggers (10 in production, restated verbatim from P2's pg_trigger
-- transcription). ALL TEN are DEPENDENCY-GUARDED: every trigger
-- function they name is unstaged in QA, so each DO block below runs
-- P2's verbatim DROP + CREATE pair via EXECUTE only when its function
-- exists in pg_proc. The missing function is named above each block
-- and in RESTAGE-NOTES.md. Guard-skipped today, they land
-- automatically on a later run once a function is staged.

-- DEPENDENCY-GUARDED: public.guard_paced_completion() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'guard_paced_completion') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guard_paced_completion ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER guard_paced_completion BEFORE INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.guard_paced_completion()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.protect_tenant_id() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'protect_tenant_id') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS protect_tenant_id ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER protect_tenant_id BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.protect_tenant_id()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.set_tenant_id_on_insert() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'set_tenant_id_on_insert') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS set_tenant_id_on_insert ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER set_tenant_id_on_insert BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.set_tenant_id_on_insert()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.audit_admin_action_update() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'audit_admin_action_update') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_audit_admin_lesson_progress_override ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_audit_admin_lesson_progress_override AFTER UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_update()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.auto_populate_tenant_id() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'auto_populate_tenant_id') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_auto_tenant_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_auto_tenant_lesson_progress BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.auto_populate_tenant_id()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.enforce_progressive_completion() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'enforce_progressive_completion') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_enforce_progressive_completion ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_enforce_progressive_completion BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.enforce_progressive_completion()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.on_lesson_complete() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'on_lesson_complete') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_lesson_complete_unlock ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_lesson_complete_unlock AFTER UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.on_lesson_complete()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.maybe_issue_certificate() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'maybe_issue_certificate') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_maybe_issue_certificate_after_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_maybe_issue_certificate_after_lesson_progress AFTER INSERT OR UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.maybe_issue_certificate()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.sync_enrollment_progress() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'sync_enrollment_progress') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_sync_enrollment_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_sync_enrollment_progress AFTER INSERT OR UPDATE OF progress_percent ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.sync_enrollment_progress()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.validate_lesson_progress() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'validate_lesson_progress') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_validate_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_validate_lesson_progress BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.validate_lesson_progress()';
  END IF;
END $qa_trg$;

-- QA-scoped service policy (Source S1, carried from v1 Part A
-- verbatim): the walk's server-side progress reads/writes run through
-- the service role, and production's own service-side policies for
-- this table are among the dependency-guarded set above. (v1 also
-- carried a qa_lesson_progress_owner SELECT policy; it is NOT
-- restated here because production's own owner policies —
-- lesson_progress_own, lp_owner_select and the "Users can … own
-- lesson progress" set — land on this run and cover that read.)
DROP POLICY IF EXISTS qa_lesson_progress_service ON public.lesson_progress;
CREATE POLICY qa_lesson_progress_service ON public.lesson_progress FOR ALL TO service_role USING (true) WITH CHECK (true);
-- QA access grants, carried from v1 Part A (see the note in Part A'):
-- the December 28 production read captured definitions, not grants.
GRANT SELECT ON public.lesson_progress TO authenticated;
GRANT ALL ON public.lesson_progress TO service_role;

COMMIT;
