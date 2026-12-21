-- Ensure the auth profile-provisioning invariant actually exists in every
-- project: public.handle_new_user() (the hardened definition from
-- 20261124153906_restore_trusted_auth_profile_authority.sql), the
-- on_auth_user_created trigger on auth.users, and an active platform-owner
-- tenant for the function to resolve.
--
-- Why: the persistent QA project (elevate-lms-qa) had NONE of the three —
-- no function, no trigger, and its sole tenant (slug 'elevate-lms-qa') had
-- is_platform_owner = false — because the desktop-chrome workflow applies
-- no migrations to that long-lived project and its fixtures were seeded
-- manually. enrollment-lifecycle.spec.ts therefore polled the full 15s for
-- a profile the trigger could never create (E2E desktop-chrome shard 4/4,
-- 2026-12-17). The same state was applied directly to the QA project only
-- on 2026-12-17 and verified with a disposable auth user (profile created
-- in the QA tenant, then deleted); this migration makes fresh and rebuilt
-- projects inherit it instead of depending on that manual step.
--
-- Safety: every statement is idempotent. The platform-owner backfill only
-- fires when NO tenant is flagged yet, so on production (whose
-- 'elevate-for-humanity' tenant is already the platform owner) it is a
-- no-op, and the function/trigger definitions below are byte-equivalent in
-- behaviour to the ones production already runs.

UPDATE public.tenants
SET is_platform_owner = true
WHERE slug IN ('elevate-for-humanity', 'elevate-lms-qa')
  AND COALESCE(status, 'active') = 'active'
  AND NOT EXISTS (SELECT 1 FROM public.tenants WHERE is_platform_owner = true);

-- Authority is server-managed; public signup metadata supplies display names only.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tenant uuid;
  v_full_name text;
  v_role text;
  v_metadata_tenant text;
  v_allowed_roles text[] := ARRAY['super_admin','admin','org_admin','advisor','staff','instructor','test_admin','proctor','student','learner','user','delegate','grant_client','apprentice','barber_apprentice','cosmetology_apprentice','sponsor','employer','recruiter','partner','host_shop','host_shop_admin','workforce_partner','parent','creator','case_manager','workforce_board','workforce_board_admin','program_holder','site_coordinator','provider','provider_admin','mentor','guest','applicant'];
BEGIN
  v_metadata_tenant := NEW.raw_app_meta_data ->> 'tenant_id';

  IF v_metadata_tenant IS NOT NULL AND v_metadata_tenant ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    SELECT id INTO v_tenant
    FROM public.tenants
    WHERE id = v_metadata_tenant::uuid
      AND COALESCE(status,'active') = 'active'
    LIMIT 1;
  END IF;

  IF NULLIF(v_metadata_tenant, '') IS NOT NULL AND v_tenant IS NULL THEN
    RAISE EXCEPTION 'Trusted profile tenant is not an active configured tenant';
  END IF;

  IF v_tenant IS NULL THEN
    SELECT id INTO v_tenant
    FROM public.tenants
    WHERE is_platform_owner = true
      AND COALESCE(status,'active') = 'active'
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'No active platform-owner tenant is configured for profile provisioning';
  END IF;

  v_full_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data ->> 'full_name',''),
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data ->> 'first_name','') || ' ' || COALESCE(NEW.raw_user_meta_data ->> 'last_name','')),'')
  );

  v_role := lower(COALESCE(NEW.raw_app_meta_data ->> 'role','student'));
  IF NOT (v_role = ANY(v_allowed_roles)) THEN
    v_role := 'student';
  END IF;

  INSERT INTO public.profiles (id,email,role,tenant_id,full_name,last_sign_in_at)
  VALUES (NEW.id,NEW.email,v_role,v_tenant,v_full_name,NEW.last_sign_in_at)
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        role = CASE WHEN profiles.role IN ('student','guest') THEN EXCLUDED.role ELSE profiles.role END,
        full_name = COALESCE(EXCLUDED.full_name,profiles.full_name),
        tenant_id = COALESCE(profiles.tenant_id,EXCLUDED.tenant_id),
        last_sign_in_at = COALESCE(NEW.last_sign_in_at,profiles.last_sign_in_at),
        updated_at = now();

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO service_role;

-- Re-attach trigger (idempotent)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
