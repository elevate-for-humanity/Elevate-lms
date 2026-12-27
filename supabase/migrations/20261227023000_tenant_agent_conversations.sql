-- Tenant owner agent conversations: persistent per-agent chat threads for
-- hosted-website owners (Dec 27, 2026).
--
-- Root need, ordered by Elizabeth Dec 27, 2026 ("go ahead and build her
-- actual chat boxes"): the Legacy 83 owner backend provisioned the ai-team
-- addon (PARIS / ELLIE / LIZZY / ZORA) on the tenant, but ELLIE, LIZZY and
-- ZORA had no customer chat surface anywhere on the platform, and PARIS's
-- only surface was the public visitor assistant and the subscription-gated
-- builder editor. The owner dashboard now carries one real chat box per
-- agent, backed by these tables.
--
-- One conversation row is the owner's current thread with one agent for one
-- website; messages hang off it in order. Access is evaluated server-side in
-- the /api/tenant-sites/agent-chat route: the caller must pass
-- canManageHostedWebsite for the website AND the site's tenant must carry
-- the agent's platform feature (ai_paris / ai_ellie / ai_lizzy / ai_zora).
-- RLS is enabled with no public policies: all reads/writes go through the
-- service-role admin client after those checks, matching
-- website_collaborators / tenant_site_leads.

create table if not exists public.tenant_agent_conversations (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null references public.user_websites(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  agent text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_agent_conversations_agent_check
    check (agent in ('paris', 'ellie', 'lizzy', 'zora'))
);

create unique index if not exists tenant_agent_conversations_thread_key
  on public.tenant_agent_conversations (website_id, user_id, agent);

create index if not exists tenant_agent_conversations_user_idx
  on public.tenant_agent_conversations (user_id, updated_at desc);

create table if not exists public.tenant_agent_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.tenant_agent_conversations(id) on delete cascade,
  role text not null,
  content text not null,
  created_at timestamptz not null default now(),
  constraint tenant_agent_messages_role_check check (role in ('user', 'assistant'))
);

create index if not exists tenant_agent_messages_conversation_idx
  on public.tenant_agent_messages (conversation_id, created_at);

alter table public.tenant_agent_conversations enable row level security;
alter table public.tenant_agent_messages enable row level security;

comment on table public.tenant_agent_conversations is
  'Per-owner, per-agent chat threads for hosted tenant websites. Access is evaluated server-side via canManageHostedWebsite plus the tenant ai-team feature gate in /api/tenant-sites/agent-chat; RLS stays closed to anon/authenticated roles.';
comment on table public.tenant_agent_messages is
  'Messages for tenant_agent_conversations, in thread order. Service-role access only, behind the agent-chat route checks.';
