-- Explicit client-deny policies document the service-only worker boundary and
-- keep database advisors from mistaking policy-less RLS for an omission.
--
-- Replay guard (2027-01-02): both policies already exist on the
-- production-shaped database (verified in pg_policies; the applied
-- twin 20260908113735 created them), so each unguarded CREATE POLICY
-- failed with 42710. Each creation is now preceded by DROP POLICY IF
-- EXISTS; the definitions are unchanged.

drop policy if exists course_production_runs_service_only on public.course_production_runs;
create policy course_production_runs_service_only
  on public.course_production_runs
  for all
  to authenticated
  using (false)
  with check (false);

drop policy if exists course_production_worker_stages_service_only on public.course_production_worker_stages;
create policy course_production_worker_stages_service_only
  on public.course_production_worker_stages
  for all
  to authenticated
  using (false)
  with check (false);
