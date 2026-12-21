-- Isolated QA portal notifications. Refuse unexpected schemas or projects.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog,public;
do $qa$
begin
  if to_regclass('private.qa_environment_identity') is null then
    raise exception 'QA_IDENTITY_REQUIRED';
  end if;
  if (select array_agg(project_ref) from private.qa_environment_identity)
      is distinct from array['isdgjcdabhxxozarmxta']::text[] then
    raise exception 'QA_WRONG_PROJECT';
  end if;
end;
$qa$;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  type text not null check (type in (
    'info','success','warning','error','alert','message','reminder','system',
    'enrollment','payment','document','document_approved','document_rejected',
    'document_uploaded','application','onboarding','competency','ojt',
    'checkpoint','certificate','announcement'
  )),
  title text not null,
  message text not null,
  action_url text,
  action_label text,
  metadata jsonb default '{}'::jsonb,
  idempotency_key text unique,
  read boolean default false,
  created_at timestamptz default now(),
  tenant_id uuid references public.tenants(id),
  link text,
  read_at timestamptz,
  course_id uuid references public.courses(id) on delete cascade,
  data jsonb,
  notification_type text,
  priority text,
  recipient_type text,
  status text
);
create index notifications_user_created_idx on public.notifications(user_id, created_at desc);
create index notifications_course_idx on public.notifications(course_id);
create index notifications_tenant_idx on public.notifications(tenant_id);
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select, update (read, read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notifications to service_role;
create policy notifications_read_own on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_mark_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
notify pgrst, 'reload schema';
commit;
