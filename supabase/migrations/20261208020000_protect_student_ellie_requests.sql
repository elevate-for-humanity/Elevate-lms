-- Only the server-side student workflow can create or change a verified request.
-- Historical requests retain their existing status and carry no verified origin.
alter table public.ellie_pending_actions
  add column if not exists student_origin_verified boolean not null default false;

drop policy if exists ellie_client_insert on public.ellie_pending_actions;
create policy ellie_client_insert on public.ellie_pending_actions
  as restrictive for insert to authenticated, anon with check (not student_origin_verified);

drop policy if exists ellie_client_update on public.ellie_pending_actions;
create policy ellie_client_update on public.ellie_pending_actions
  as restrictive for update to authenticated, anon
  using (not student_origin_verified) with check (not student_origin_verified);

drop policy if exists ellie_client_delete on public.ellie_pending_actions;
create policy ellie_client_delete on public.ellie_pending_actions
  as restrictive for delete to authenticated, anon using (not student_origin_verified);

revoke truncate on table public.ellie_pending_actions from public, authenticated, anon;
