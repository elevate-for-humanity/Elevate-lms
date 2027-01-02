-- Keep the production profiles.role constraint aligned with the canonical RBAC registry.
-- org_admin and other canonical roles are used by portal and trial provisioning flows.

-- Replay guard (2027-01-02): production data has since gained roles this
-- list predates (site_coordinator, added 2026-09-25 by
-- 20260925120500_site_coordinator_role.sql, whose rows exist in
-- production, and production's live profiles_role_check is the wider
-- later definition). Re-executing the drop + narrower re-add against the
-- production-shaped database fails with 23514 (existing site_coordinator
-- rows violate the narrower list). The pair now runs only when no
-- existing row would violate this list; where it runs (e.g. a fresh
-- replay at this file's position, before those roles existed), the
-- original statements execute unchanged, and the later widening
-- migrations proceed as authored.
do $$
begin
  if not exists (
    select 1 from public.profiles
    where role is not null
      and role <> all (array[
        'super_admin','admin','org_admin','advisor','staff','instructor','test_admin','proctor',
        'student','learner','user','delegate','grant_client','apprentice','barber_apprentice',
        'cosmetology_apprentice','sponsor','employer','recruiter','partner','host_shop','host_shop_admin',
        'workforce_partner','parent','creator','case_manager','workforce_board','workforce_board_admin',
        'program_holder','provider','provider_admin','mentor','guest'
      ]::text[])
  ) then
    execute 'ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check';
    execute $add$
      ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_role_check CHECK (
          role = ANY (ARRAY[
            'super_admin','admin','org_admin','advisor','staff','instructor','test_admin','proctor',
            'student','learner','user','delegate','grant_client','apprentice','barber_apprentice',
            'cosmetology_apprentice','sponsor','employer','recruiter','partner','host_shop','host_shop_admin',
            'workforce_partner','parent','creator','case_manager','workforce_board','workforce_board_admin',
            'program_holder','provider','provider_admin','mentor','guest'
          ]::text[])
        )
    $add$;
  end if;
end $$;
