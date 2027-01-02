-- Holder dashboards use server-side, scoped projections. Prevent direct raw-row
-- access from Enchanted Hearts sessions, where permissive legacy policies could
-- otherwise expose contact columns. Admin and service-role workflows remain available.
-- Replay guard (2027-01-02): this policy already exists on the
-- production-shaped database (the applied twin 20261009150619 created
-- it), so the unguarded CREATE POLICY failed with 42710. It is now
-- preceded by DROP POLICY IF EXISTS; the definition is unchanged.
DROP POLICY IF EXISTS enchanted_hearts_no_raw_applicant_access ON public.program_holder_students;
CREATE POLICY enchanted_hearts_no_raw_applicant_access
ON public.program_holder_students AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT EXISTS (
  SELECT 1 FROM public.program_holders ph
  WHERE ph.user_id = (SELECT auth.uid())
    AND concat_ws(' ', ph.organization_name, ph.name) ILIKE '%enchanted hearts%'
));
