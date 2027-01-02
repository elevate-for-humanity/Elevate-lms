-- Replay guard (2027-01-02): this policy already exists on the
-- production-shaped database (created there by the applied twin
-- 20260818223101), so the unguarded CREATE POLICY failed with 42710.
-- The creation is preceded by DROP POLICY IF EXISTS, the guard class
-- used across this migration chain; the definition is unchanged.
drop policy if exists "rapids_action_queue_admin_read" on public.rapids_action_queue;
create policy "rapids_action_queue_admin_read"
on public.rapids_action_queue
for select
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.role::text,'')) in ('super_admin','admin','staff')
  )
);

comment on policy "rapids_action_queue_admin_read" on public.rapids_action_queue is 'Administrative read-only visibility; queue mutations remain service-role controlled.';
