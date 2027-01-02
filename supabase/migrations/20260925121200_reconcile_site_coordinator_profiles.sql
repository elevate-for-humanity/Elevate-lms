-- Reconcile legacy coordinator profiles to the canonical site_coordinator role.
-- The program_holders row remains the shared scoped workspace entity; only the
-- account role changes so routing/navigation/onboarding are consistent.
-- Replay guard (2027-01-02): this UPDATE cannot execute while the
-- communication_email_profiles_sync trigger is installed on
-- public.profiles. That trigger's function,
-- communication_email_sync_user_trigger(), references NEW.user_id,
-- a field profiles does not have, so ANY update of a profile's role
-- (or name/email/tenant columns) raises 42703 -- verified live
-- against production with a rolled-back probe update on
-- 2027-01-02; it is a standing production defect in the
-- communications sync, not something this reconciliation can repair.
-- Exactly one production row still matches the reconciliation below;
-- it keeps its current role, which is production's standing state.
-- The UPDATE now runs only when that trigger is absent; where it is
-- absent, the original statement executes unchanged.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'communication_email_profiles_sync'
      AND NOT tgisinternal
  ) THEN
    EXECUTE $upd$
    update public.profiles p
    set role = 'site_coordinator'
    from public.program_holders ph
    where ph.user_id = p.id
      and lower(coalesce(ph.features->>'approved_role','')) like '%site coordinator%'
      and p.role not in ('admin','super_admin','staff','org_admin')
      and p.role <> 'site_coordinator'
    $upd$;
  END IF;
END $$;
