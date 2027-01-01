-- 20260808181046_community_realtime_and_onboarding: record of the migration applied to production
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

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notifications','community_notifications','messages','community_posts','community_post_comments','community_post_likes'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.community_visibility_welcome()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.community_visible = true AND COALESCE(OLD.community_visible, false) = false THEN
    INSERT INTO public.community_notifications(user_id,actor_id,type,source_id,title,message,href)
    VALUES(NEW.id,NULL,'system','community-welcome-'||NEW.id::text,'Welcome to Elevate Community','Your community profile is now visible. Join a study group, introduce yourself, explore events and career opportunities, or open the AI Team for help.','/lms/community');
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS community_visibility_welcome_trigger ON public.profiles;
CREATE TRIGGER community_visibility_welcome_trigger AFTER UPDATE OF community_visible ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.community_visibility_welcome();
DROP POLICY IF EXISTS admin_bypass_insert ON public.messages;
DROP POLICY IF EXISTS admin_bypass_update ON public.messages;
