-- Team chat thread correction (Dec 27, 2026).
--
-- Elizabeth corrected the design the same night the per-agent chat tables
-- landed (20261227023000): "They don't need separate chat boxes... they
-- need to work as one team." The owner dashboard now carries ONE team
-- conversation per (website, owner) — PARIS, ELLIE, LIZZY and ZORA divide
-- each message between them and answer as one crew.
--
-- Changes: the thread key is (website_id, user_id) alone, and the agent
-- check admits the single 'team' thread value the team-chat route writes.
-- The per-agent values stay permitted so no historical row can ever break
-- the constraint; the route only writes 'team'. The table is new and held
-- no production conversations when this ran.

alter table public.tenant_agent_conversations
  drop constraint if exists tenant_agent_conversations_agent_check;

alter table public.tenant_agent_conversations
  add constraint tenant_agent_conversations_agent_check
  check (agent in ('paris', 'ellie', 'lizzy', 'zora', 'team'));

drop index if exists public.tenant_agent_conversations_thread_key;

create unique index if not exists tenant_agent_conversations_team_thread_key
  on public.tenant_agent_conversations (website_id, user_id);

comment on table public.tenant_agent_conversations is
  'One team chat thread per (website, owner): PARIS, ELLIE, LIZZY and ZORA answer as one crew (agent = ''team''). Access is evaluated server-side via canManageHostedWebsite plus the tenant ai-team feature gate in /api/tenant-sites/team-chat; RLS stays closed to anon/authenticated roles.';
