-- 20261007222834_optimize_rls_auth_calls_in_23_advised_policies: record of the migration applied to production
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

DO $body$ DECLARE p record; q text; w text; command text; BEGIN FOR p IN SELECT pol.* FROM pg_policies pol JOIN (VALUES ('apprentice_service_logs','host_shop_owners_read_assigned_service_logs'),('competency_log','competency_log_apprentice_insert'),('image_moderation_reviews','users_read_own_image_reviews'),('apprenticeship_standard_competencies','host_shop_owners_read_apprenticeship_standards'),('candidate_employment_profiles','verified_employers_read_consented_candidates'),('ojt_competency_signoffs','host_shop_owners_insert_assigned_signoffs'),('ojt_competency_signoffs','host_shop_owners_read_assigned_signoffs'),('microcourse_order_items','buyers read own microcourse order items'),('microcourse_orders','buyers read own microcourse orders'),('candidate_employer_referrals','employer_reads_own_candidate_referrals'),('business_profiles','business_profiles_admin_manage'),('business_reviews','business_reviews_admin_manage'),('listing_status','listing_status_admin_manage'),('program_holder_office_messages','program_holder_office_messages_participant'),('program_holder_office_messages','program_holder_office_messages_recipient_update'),('program_holder_office_messages','program_holder_office_messages_send'),('program_holder_meetings','program_holder_meetings_own'),('image_release_consents','image_release_insert_own'),('image_release_consents','image_release_select_own'),('image_release_consents','image_release_update_own'),('theory_activity_sessions','theory_activity_owner_select'),('communication_messages','tenant uses communication messages'),('communication_onboarding_progress','user manages own communications onboarding')) v(tbl,policy) ON pol.tablename=v.tbl AND pol.policyname=v.policy WHERE pol.schemaname='public' LOOP q:=p.qual; w:=p.with_check; IF q IS NOT NULL THEN q:=replace(q,'auth.uid()','(select auth.uid())'); q:=replace(q,'auth.role()','(select auth.role())'); q:=replace(q,'auth.jwt()','(select auth.jwt())'); END IF; IF w IS NOT NULL THEN w:=replace(w,'auth.uid()','(select auth.uid())'); w:=replace(w,'auth.role()','(select auth.role())'); w:=replace(w,'auth.jwt()','(select auth.jwt())'); END IF; IF q IS DISTINCT FROM p.qual OR w IS DISTINCT FROM p.with_check THEN command:=format('ALTER POLICY %I ON public.%I',p.policyname,p.tablename); IF q IS NOT NULL THEN command:=command||format(' USING (%s)',q); END IF; IF w IS NOT NULL THEN command:=command||format(' WITH CHECK (%s)',w); END IF; EXECUTE command; END IF; END LOOP; END $body$;
