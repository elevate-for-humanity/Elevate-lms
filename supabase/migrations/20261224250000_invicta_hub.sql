-- Invicta hub — spaces, goals, chat, library/feed/idea support tables
-- (Elizabeth Greene, Dec 24, 2026).
--
-- The standalone Invicta app's hub layer (lib/invicta/hub.ts) organizes a
-- customer's studio work: spaces group runs, goals track outcomes and the
-- runs aimed at them, chat messages are the customer's conversation with
-- the studio, and idea actions record which derived suggestions the
-- customer acted on or dismissed. Every row is scoped to ONE customer
-- (user_id, on delete cascade) and jobs stay public.studio_runs rows —
-- the link tables below only attach a customer's own runs to their own
-- spaces / goals; they never copy run data.
--
-- RLS / grant style mirrors
-- 20261224230000_invicta_customer_workspaces.sql exactly: an
-- owner-select policy for authenticated, an all policy for service_role,
-- and a revoke/grant block per table. All writes go through the
-- service_role hub layer, which scopes every query by user_id.

create table if not exists public.invicta_spaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  settings jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_spaces is
  'One Invicta customer''s spaces: named groupings of their studio runs, owned by lib/invicta/hub.ts.';
comment on column public.invicta_spaces.settings is
  'Space settings shape: { stack, environment, default_model, default_intensity } — all nullable strings. default_model / default_intensity are the per-space model personalization the models feature reads.';

create table if not exists public.invicta_space_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  space_id uuid not null references public.invicta_spaces(id) on delete cascade,
  run_id uuid not null references public.studio_runs(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (space_id, run_id)
);

comment on table public.invicta_space_runs is
  'Links a customer''s own studio runs to their spaces. unique (space_id, run_id) makes attaching a run idempotent.';

create table if not exists public.invicta_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  detail text,
  target_date date,
  status text not null default 'active'
    check (status in ('active', 'achieved', 'archived')),
  space_id uuid references public.invicta_spaces(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_goals is
  'One Invicta customer''s goals: outcomes they are aiming at, optionally inside one space, with progress read from the runs linked in invicta_goal_runs.';

create table if not exists public.invicta_goal_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null references public.invicta_goals(id) on delete cascade,
  run_id uuid not null references public.studio_runs(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (goal_id, run_id)
);

comment on table public.invicta_goal_runs is
  'Links a customer''s own studio runs to their goals. unique (goal_id, run_id) makes attaching a run idempotent.';

create table if not exists public.invicta_chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('customer', 'studio')),
  body text not null,
  run_id uuid references public.studio_runs(id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.invicta_chat_messages is
  'The Invicta hub chat: one customer''s messages with the studio, optionally tied to the run a message directed or discussed.';

create table if not exists public.invicta_idea_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idea_key text not null,
  action text not null check (action in ('acted', 'dismissed')),
  run_id uuid references public.studio_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, idea_key)
);

comment on table public.invicta_idea_actions is
  'One row per hub idea a customer acted on or dismissed (unique per user + idea_key), so derived ideas in lib/invicta/hub.ts never resurface once answered.';

create index if not exists invicta_spaces_user_idx
  on public.invicta_spaces (user_id);
create index if not exists invicta_space_runs_user_idx
  on public.invicta_space_runs (user_id);
create index if not exists invicta_space_runs_space_idx
  on public.invicta_space_runs (space_id);
create index if not exists invicta_goals_user_idx
  on public.invicta_goals (user_id);
create index if not exists invicta_goal_runs_user_idx
  on public.invicta_goal_runs (user_id);
create index if not exists invicta_goal_runs_goal_idx
  on public.invicta_goal_runs (goal_id);
create index if not exists invicta_chat_messages_user_created_idx
  on public.invicta_chat_messages (user_id, created_at);
create index if not exists invicta_idea_actions_user_idx
  on public.invicta_idea_actions (user_id);

alter table public.invicta_spaces enable row level security;
alter table public.invicta_space_runs enable row level security;
alter table public.invicta_goals enable row level security;
alter table public.invicta_goal_runs enable row level security;
alter table public.invicta_chat_messages enable row level security;
alter table public.invicta_idea_actions enable row level security;

drop policy if exists invicta_spaces_select_own on public.invicta_spaces;
create policy invicta_spaces_select_own
  on public.invicta_spaces
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_spaces_service_role on public.invicta_spaces;
create policy invicta_spaces_service_role
  on public.invicta_spaces
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_space_runs_select_own on public.invicta_space_runs;
create policy invicta_space_runs_select_own
  on public.invicta_space_runs
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_space_runs_service_role on public.invicta_space_runs;
create policy invicta_space_runs_service_role
  on public.invicta_space_runs
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_goals_select_own on public.invicta_goals;
create policy invicta_goals_select_own
  on public.invicta_goals
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_goals_service_role on public.invicta_goals;
create policy invicta_goals_service_role
  on public.invicta_goals
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_goal_runs_select_own on public.invicta_goal_runs;
create policy invicta_goal_runs_select_own
  on public.invicta_goal_runs
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_goal_runs_service_role on public.invicta_goal_runs;
create policy invicta_goal_runs_service_role
  on public.invicta_goal_runs
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_chat_messages_select_own on public.invicta_chat_messages;
create policy invicta_chat_messages_select_own
  on public.invicta_chat_messages
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_chat_messages_service_role on public.invicta_chat_messages;
create policy invicta_chat_messages_service_role
  on public.invicta_chat_messages
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_idea_actions_select_own on public.invicta_idea_actions;
create policy invicta_idea_actions_select_own
  on public.invicta_idea_actions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_idea_actions_service_role on public.invicta_idea_actions;
create policy invicta_idea_actions_service_role
  on public.invicta_idea_actions
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.invicta_spaces from anon, authenticated;
grant select on public.invicta_spaces to authenticated;
grant all on public.invicta_spaces to service_role;

revoke all on public.invicta_space_runs from anon, authenticated;
grant select on public.invicta_space_runs to authenticated;
grant all on public.invicta_space_runs to service_role;

revoke all on public.invicta_goals from anon, authenticated;
grant select on public.invicta_goals to authenticated;
grant all on public.invicta_goals to service_role;

revoke all on public.invicta_goal_runs from anon, authenticated;
grant select on public.invicta_goal_runs to authenticated;
grant all on public.invicta_goal_runs to service_role;

revoke all on public.invicta_chat_messages from anon, authenticated;
grant select on public.invicta_chat_messages to authenticated;
grant all on public.invicta_chat_messages to service_role;

revoke all on public.invicta_idea_actions from anon, authenticated;
grant select on public.invicta_idea_actions to authenticated;
grant all on public.invicta_idea_actions to service_role;
