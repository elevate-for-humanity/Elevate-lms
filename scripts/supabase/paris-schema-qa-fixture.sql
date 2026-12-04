-- Synthetic pre-migration schema, never apply to a connected environment.
create role anon; create role authenticated; create role service_role;
      create table public.studio_runs(id uuid primary key,user_id uuid,organization_id uuid,idempotency_key text,context jsonb,checkpoint_version integer not null default 0);
      create table public.studio_run_steps(id uuid primary key);
      create table public.ai_tasks(id uuid primary key);
      create table public.ai_task_steps(id uuid primary key);
      create table public.ai_memory(agent_id uuid,user_id uuid,tenant_id uuid,key text,scope text,category text,content text,metadata jsonb,updated_at timestamptz);
      create table public.paris_code_repairs(id uuid primary key, fingerprint text);
      alter table public.paris_code_repairs enable row level security;
      create policy existing_private_scope on public.paris_code_repairs for select using(false);
      insert into public.paris_code_repairs values ('00000000-0000-0000-0000-000000000001','existing');

create table public.ai_approvals(id uuid primary key);
create table public.studio_run_events(id uuid primary key);
create table public.studio_run_step_dependencies(id uuid primary key);
alter table public.ai_approvals enable row level security;
alter table public.ai_memory enable row level security;
alter table public.ai_task_steps enable row level security;
alter table public.ai_tasks enable row level security;
alter table public.studio_run_events enable row level security;
alter table public.studio_run_step_dependencies enable row level security;
alter table public.studio_run_steps enable row level security;
alter table public.studio_runs enable row level security;
