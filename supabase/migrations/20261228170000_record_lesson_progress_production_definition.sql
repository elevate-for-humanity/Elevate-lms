-- lesson_progress: record the PRODUCTION definition of the table.
--
-- Why this file exists (student-view audit, Dec 28, 2026): the repo
-- holds two conflicting founding-form CREATEs for lesson_progress and
-- neither describes production. The January 2026 form
-- (20260124000004_pwa_tables.sql) is TEXT-keyed (course_slug, lesson_id
-- text, UNIQUE (user_id, course_slug, lesson_id)); the July 2026 form
-- (20260707000001_critical_missing_tables.sql) points lesson_id at
-- curriculum_lessons with a progress_percentage column and no
-- course_id, and was a no-op wherever the January table existed. A
-- third migration (20260707000002) orders the table renamed to
-- lesson_completions, unreversed in the repo. Production's table is a
-- third shape again: UUID lesson_id, an enrollment_id wired to
-- program_enrollments, a tenant_id held NOT NULL by a CHECK rather
-- than a column constraint, and RLS both enabled and FORCED. This file
-- records the table exactly as production carries it today.
--
-- REPAIR (Dec 28, 2026, owner order — fix it, do not leave it): this
-- version's file as first landed (commit b601e268) was defective and
-- was never applied or enrolled, so the version was still free. Its
-- lesson_progress_partner_read statement was syntactically unbalanced
-- (Postgres 42601) and recorded a superseded definition (joining
-- apprentice_placements -> apprentices -> profiles on
-- p.id = auth.uid(); production joins apprentice_placements ->
-- shop_staff -> shops on ap.student_id = lesson_progress.user_id);
-- its index census recorded 10 of production's 17 standalone indexes;
-- require_privileged_aal2 was recorded permissive where production
-- carries it RESTRICTIVE; and two recorded trigger names
-- (trg_enforce_progressive_completion, trg_validate_lesson_progress)
-- do not exist on the production table, which instead carries
-- trg_enforce_lesson_progress_checkpoint_gate and
-- update_lesson_progress_updated_at. Every section of this file was
-- therefore re-extracted from live production and the file rewritten
-- to record the current definitions exactly; before application it
-- was executed against production inside a rolled-back transaction
-- and the in-transaction definitions diffed against production's --
-- zero differences -- and production was read back unchanged after
-- application.
--
-- Notes on the recorded shape:
-- * Production's column ordinals have gaps (no columns at positions
--   16 and 21 -- columns dropped in the table's history). The CREATE
--   below lists the surviving 21 columns in production ordinal order.
-- * The primary key index is created by the inline primary key and
--   the unique-constraint index by its constraint; the index section
--   carries the remaining 17 of production's 19 indexes.
-- * Three policies are RESTRICTIVE in production and are recorded
--   as such: paced_progress_insert, paced_progress_update, and
--   require_privileged_aal2. Every other policy is permissive.
-- * The trigger functions themselves are recorded in their own
--   migrations and are out of scope here; only the trigger
--   definitions on this table are recorded.
--
-- Source: live production schema read on 2026-12-28 via the
-- Management API (pg_attribute / pg_attrdef, pg_constraint /
-- pg_get_constraintdef, pg_index / pg_get_indexdef, pg_policy /
-- pg_get_expr, pg_trigger / pg_get_triggerdef, pg_class),
-- cross-checked against pg_policies. Integrity fingerprints
-- of the extraction (md5 of the canonical snapshot sections):
--   columns md5 5cdac8955b8fa99fdaf43e522f7e6aa9
--   constraints md5 6b901d78c723bedcbd721f48770cab69
--   indexes md5 38949c664ca9a29c5db0052dd2d60030
--   policies md5 ce096ca0dbd59e98d3bd2ec77221b793
--   triggers md5 865d93698a644cd998ad9bcfb141cde8
--
-- Safety: every statement is guarded -- CREATE TABLE IF NOT
-- EXISTS, constraint adds checked against pg_constraint,
-- CREATE INDEX IF NOT EXISTS, DROP POLICY / DROP TRIGGER IF
-- EXISTS before each CREATE. There are no destructive
-- statements and no data movement. Against production as it
-- stands, each statement either skips or restates the
-- identical production definition, so applying this file
-- changes nothing there; on a fresh database it is the
-- definition production actually runs.
--
-- Recorded census: 21 columns, 7 constraints
-- (primary key inline), 19 indexes (17 standalone;
-- the rest back the primary key / unique constraints), 20
-- policies, 10 triggers. RLS enabled: true, forced: true.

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
-- 6 of production's 7 constraints are added here, each guarded).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_enrollment_fk') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_enrollment_fk FOREIGN KEY (enrollment_id) REFERENCES program_enrollments(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_program_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_program_id_fkey FOREIGN KEY (program_id) REFERENCES programs(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_not_null') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_not_null CHECK ((tenant_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_lesson_id_key') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_lesson_id_key UNIQUE (user_id, lesson_id);
  END IF;
END $$;

-- Indexes (17 standalone; the constraint-backed indexes are created
-- by the primary key and unique constraints above).
CREATE INDEX IF NOT EXISTS idx_fk_lesson_progress_2b366b2398e1 ON public.lesson_progress USING btree (program_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_completed ON public.lesson_progress USING btree (user_id, course_slug) WHERE (completed = true);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_course ON public.lesson_progress USING btree (user_id, course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_course_id ON public.lesson_progress USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_enrollment ON public.lesson_progress USING btree (enrollment_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_lesson ON public.lesson_progress USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_lesson_id ON public.lesson_progress USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_progress_percent ON public.lesson_progress USING btree (progress_percent);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_tenant_user ON public.lesson_progress USING btree (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user ON public.lesson_progress USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_completed ON public.lesson_progress USING btree (user_id, completed);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_course ON public.lesson_progress USING btree (user_id, course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_id ON public.lesson_progress USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_lesson ON public.lesson_progress USING btree (user_id, lesson_id);
CREATE INDEX IF NOT EXISTS idx_progress_course_created ON public.lesson_progress USING btree (course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_progress_course_engaged ON public.lesson_progress USING btree (course_id, engagement_verified) WHERE (engagement_verified IS TRUE);
CREATE INDEX IF NOT EXISTS idx_progress_user_status ON public.lesson_progress USING btree (user_id, completed, created_at DESC);

-- Row level security: enabled in production, and FORCED.
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_progress FORCE ROW LEVEL SECURITY;

-- Policies (20), restated verbatim from pg_policy / pg_get_expr.
DROP POLICY IF EXISTS "Users can insert own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can insert own lesson progress" ON public.lesson_progress
  FOR INSERT TO public
  WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

DROP POLICY IF EXISTS "Users can update own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can update own lesson progress" ON public.lesson_progress
  FOR UPDATE TO public
  USING ((( SELECT auth.uid() AS uid) = user_id));

DROP POLICY IF EXISTS "Users can view own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can view own lesson progress" ON public.lesson_progress
  FOR SELECT TO public
  USING ((( SELECT auth.uid() AS uid) = user_id));

DROP POLICY IF EXISTS lesson_progress_admin_delete ON public.lesson_progress;
CREATE POLICY lesson_progress_admin_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))));

DROP POLICY IF EXISTS lesson_progress_admin_insert ON public.lesson_progress;
CREATE POLICY lesson_progress_admin_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))));

DROP POLICY IF EXISTS lesson_progress_admin_read ON public.lesson_progress;
CREATE POLICY lesson_progress_admin_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (is_instructor());

DROP POLICY IF EXISTS lesson_progress_admin_update ON public.lesson_progress;
CREATE POLICY lesson_progress_admin_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))));

DROP POLICY IF EXISTS lesson_progress_own ON public.lesson_progress;
CREATE POLICY lesson_progress_own ON public.lesson_progress
  FOR ALL TO authenticated
  USING ((user_id = auth.uid()))
  WITH CHECK ((user_id = auth.uid()));

DROP POLICY IF EXISTS lesson_progress_partner_read ON public.lesson_progress;
CREATE POLICY lesson_progress_partner_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (((tenant_id = rpc_private.get_current_tenant_id()) AND (EXISTS ( SELECT 1 FROM ((apprentice_placements ap JOIN shop_staff ss ON (((ss.shop_id = ap.shop_id) AND (ss.tenant_id = ap.tenant_id)))) JOIN shops s ON (((s.id = ss.shop_id) AND (s.tenant_id = ss.tenant_id)))) WHERE ((ap.student_id = lesson_progress.user_id) AND (ss.user_id = ( SELECT auth.uid() AS uid)) AND (ss.active = true) AND (s.active = true))))));

DROP POLICY IF EXISTS lp_admin_select ON public.lesson_progress;
CREATE POLICY lp_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id())));

DROP POLICY IF EXISTS lp_owner_delete ON public.lesson_progress;
CREATE POLICY lp_owner_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

DROP POLICY IF EXISTS lp_owner_insert ON public.lesson_progress;
CREATE POLICY lp_owner_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = rpc_private.get_current_tenant_id())));

DROP POLICY IF EXISTS lp_owner_select ON public.lesson_progress;
CREATE POLICY lp_owner_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

DROP POLICY IF EXISTS lp_owner_update ON public.lesson_progress;
CREATE POLICY lp_owner_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)))
  WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = rpc_private.get_current_tenant_id())));

DROP POLICY IF EXISTS lp_super_admin_select ON public.lesson_progress;
CREATE POLICY lp_super_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (rpc_private.is_super_admin());

DROP POLICY IF EXISTS paced_progress_insert ON public.lesson_progress;
CREATE POLICY paced_progress_insert ON public.lesson_progress
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (rpc_private.paced_lesson_access(( SELECT auth.uid() AS uid), lesson_id));

DROP POLICY IF EXISTS paced_progress_update ON public.lesson_progress;
CREATE POLICY paced_progress_update ON public.lesson_progress
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (rpc_private.paced_lesson_access(( SELECT auth.uid() AS uid), lesson_id))
  WITH CHECK (rpc_private.paced_lesson_access(( SELECT auth.uid() AS uid), lesson_id));

DROP POLICY IF EXISTS require_privileged_aal2 ON public.lesson_progress;
CREATE POLICY require_privileged_aal2 ON public.lesson_progress
  AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS students_update_own_progress ON public.lesson_progress;
CREATE POLICY students_update_own_progress ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

DROP POLICY IF EXISTS students_write_own_progress ON public.lesson_progress;
CREATE POLICY students_write_own_progress ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

-- Triggers (10), restated verbatim from pg_get_triggerdef.
DROP TRIGGER IF EXISTS guard_paced_completion ON public.lesson_progress;
CREATE TRIGGER guard_paced_completion BEFORE INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION rpc_private.guard_paced_credit_write();

DROP TRIGGER IF EXISTS protect_tenant_id ON public.lesson_progress;
CREATE TRIGGER protect_tenant_id BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION prevent_tenant_id_change();

DROP TRIGGER IF EXISTS set_tenant_id_on_insert ON public.lesson_progress;
CREATE TRIGGER set_tenant_id_on_insert BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION auto_set_tenant_id();

DROP TRIGGER IF EXISTS trg_audit_admin_lesson_progress_override ON public.lesson_progress;
CREATE TRIGGER trg_audit_admin_lesson_progress_override AFTER INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION audit_admin_lesson_progress_override();

DROP TRIGGER IF EXISTS trg_auto_tenant_lesson_progress ON public.lesson_progress;
CREATE TRIGGER trg_auto_tenant_lesson_progress BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION auto_populate_tenant_id();

DROP TRIGGER IF EXISTS trg_enforce_lesson_progress_checkpoint_gate ON public.lesson_progress;
CREATE TRIGGER trg_enforce_lesson_progress_checkpoint_gate BEFORE INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION enforce_lesson_progress_checkpoint_gate();

DROP TRIGGER IF EXISTS trg_lesson_complete_unlock ON public.lesson_progress;
CREATE TRIGGER trg_lesson_complete_unlock AFTER INSERT OR UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION on_lesson_complete_check_module_unlock();

DROP TRIGGER IF EXISTS trg_maybe_issue_certificate_after_lesson_progress ON public.lesson_progress;
CREATE TRIGGER trg_maybe_issue_certificate_after_lesson_progress AFTER INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION maybe_issue_certificate_after_lesson_progress();

DROP TRIGGER IF EXISTS trg_sync_enrollment_progress ON public.lesson_progress;
CREATE TRIGGER trg_sync_enrollment_progress AFTER INSERT OR UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION sync_enrollment_progress_on_lesson_complete();

DROP TRIGGER IF EXISTS update_lesson_progress_updated_at ON public.lesson_progress;
CREATE TRIGGER update_lesson_progress_updated_at BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
