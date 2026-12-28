-- Invicta customer layer (owner order, Dec 27, 2026 — the Muse-feature
-- census gap fill): the cross-session memory, per-action permissions,
-- scheduled/proactive work, feed digests, credential vault, and media
-- items a customer owns. Every table is scoped to one customer
-- (user_id = the session user, written server-side only), RLS is on
-- with no public policies — all access runs through the platform's
-- admin client after session verification, exactly like the other
-- Invicta customer tables. A customer's rows are never readable by
-- another customer through any surface this migration enables.

-- ─── Cross-session customer memory ─────────────────────────────────
-- Facts, preferences, projects, and standing instructions the
-- customer teaches Invicta once and expects it to carry into every
-- future session. Distinct from invicta_chat_messages (the thread)
-- and from invicta_customer_preferences (settings values): this is
-- the memory the assistant retrieves. Every write and every use is
-- ledgered in invicta_customer_memory_events.
create table if not exists public.invicta_customer_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('fact', 'preference', 'project', 'instruction')),
  title text not null,
  body text not null,
  pinned boolean not null default false,
  source text not null default 'customer' check (source in ('customer', 'assistant')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_customer_memories is
  'Cross-session Invicta customer memory (Dec 27, 2026): facts, preferences, projects, standing instructions. Written and read only through lib/invicta/memory.ts, scoped to the owning customer.';

create index if not exists invicta_customer_memories_user_updated_idx
  on public.invicta_customer_memories (user_id, updated_at desc);

alter table public.invicta_customer_memories enable row level security;

create table if not exists public.invicta_customer_memory_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  memory_id uuid references public.invicta_customer_memories(id) on delete set null,
  event text not null check (event in ('created', 'updated', 'deleted', 'context_built')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.invicta_customer_memory_events is
  'Ledger for the customer memory layer: every create/update/delete, and every context build (a retrieval into an answer path) with the count of memories used. The receipt that memory use is never silent.';

create index if not exists invicta_customer_memory_events_user_created_idx
  on public.invicta_customer_memory_events (user_id, created_at);

alter table public.invicta_customer_memory_events enable row level security;

-- ─── Per-action customer permissions ───────────────────────────────
-- The customer's own Allow / Ask / Deny for the action classes
-- Invicta can take for them. A missing row means the catalog default
-- (lib/invicta/permissions.ts) — defaults preserve today's behavior,
-- so this table only ever records the customer's own tightening or
-- loosening. Enforcement points read through the same module.
create table if not exists public.invicta_customer_permissions (
  user_id uuid not null references auth.users(id) on delete cascade,
  action_key text not null,
  mode text not null check (mode in ('allow', 'ask', 'deny')),
  updated_at timestamptz not null default now(),
  primary key (user_id, action_key)
);

comment on table public.invicta_customer_permissions is
  'Per-action Allow/Ask/Deny set by the Invicta customer (Dec 27, 2026). Catalog and defaults live in lib/invicta/permissions.ts; absence of a row = the catalog default.';

alter table public.invicta_customer_permissions enable row level security;

-- ─── Scheduled & proactive customer work ───────────────────────────
-- A schedule is the customer's standing order: work a goal, run a
-- job, or post my digest — daily or weekly. The processor rides the
-- platform's existing 5-minute cron carrier (admin cron route +
-- cron-scheduler workflow) and records every firing, including the
-- firings a gate refused, in invicta_schedule_runs: a schedule never
-- fails silently and never loops unrecorded.
create table if not exists public.invicta_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('goal', 'job', 'digest')),
  title text not null,
  goal_id uuid references public.invicta_goals(id) on delete set null,
  prompt text,
  job_kind text not null default 'studio' check (job_kind in ('studio', 'browser')),
  cadence text not null check (cadence in ('daily', 'weekly')),
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_schedules is
  'Customer standing orders for Invicta (Dec 27, 2026): goal work, recurring jobs, weekly/daily digests. Fired by the invicta-schedules processor on the platform cron carrier; every firing is ledgered in invicta_schedule_runs.';

create index if not exists invicta_schedules_user_created_idx
  on public.invicta_schedules (user_id, created_at);

create index if not exists invicta_schedules_due_idx
  on public.invicta_schedules (next_run_at)
  where enabled;

alter table public.invicta_schedules enable row level security;

create table if not exists public.invicta_schedule_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.invicta_schedules(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  outcome text not null check (outcome in ('job_created', 'job_waiting', 'denied_permission', 'denied_access', 'digest_posted', 'failed')),
  run_id uuid,
  detail text,
  created_at timestamptz not null default now()
);

comment on table public.invicta_schedule_runs is
  'One row per schedule firing (Dec 27, 2026), including refusals: the outcome, the studio run it created when it created one, and the reason in words when it did not.';

create index if not exists invicta_schedule_runs_schedule_created_idx
  on public.invicta_schedule_runs (schedule_id, created_at);

alter table public.invicta_schedule_runs enable row level security;

-- ─── Feed posts written for the customer ───────────────────────────
-- The activity feed (lib/invicta/hub.ts listInvictaFeed) is derived
-- from records; these are the posts Invicta itself writes for the
-- customer — today, the scheduled digest — merged into the same feed.
create table if not exists public.invicta_feed_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('digest')),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

comment on table public.invicta_feed_posts is
  'Posts Invicta writes for the customer (Dec 27, 2026): the scheduled digest, composed from the customer''s own activity, goal progress, and current ideas. Merged into listInvictaFeed alongside the derived activity items.';

create index if not exists invicta_feed_posts_user_created_idx
  on public.invicta_feed_posts (user_id, created_at desc);

alter table public.invicta_feed_posts enable row level security;

-- ─── Customer credential vault ─────────────────────────────────────
-- The customer's own logins and keys, sealed with AES-256-GCM
-- (lib/invicta/vault.ts; envelope purpose-bound per customer + item,
-- following the platform's tax-encryption pattern). The API returns
-- metadata only; a secret leaves the vault in exactly two ways: the
-- owning customer revealing it (ledgered), or a future agent use the
-- customer's permissions allow (ledgered). key_id records which key
-- sealed the row so a dedicated vault key can be introduced without
-- invalidating existing items.
create table if not exists public.invicta_customer_vault_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  kind text not null check (kind in ('login', 'api_key', 'note')),
  username_hint text,
  sealed_payload text not null,
  key_id text not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_customer_vault_items is
  'Customer credential vault (Dec 27, 2026): sealed payloads only — AES-256-GCM envelopes from lib/invicta/vault.ts. Plaintext is never stored and never returned by the list API.';

create index if not exists invicta_customer_vault_items_user_created_idx
  on public.invicta_customer_vault_items (user_id, created_at);

alter table public.invicta_customer_vault_items enable row level security;

create table if not exists public.invicta_customer_vault_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid references public.invicta_customer_vault_items(id) on delete set null,
  event text not null check (event in ('created', 'revealed', 'used', 'deleted')),
  actor text not null default 'customer',
  created_at timestamptz not null default now()
);

comment on table public.invicta_customer_vault_events is
  'Vault ledger (Dec 27, 2026): every create, customer reveal, agent use, and delete. A vault use without a row here cannot happen through lib/invicta/vault.ts.';

create index if not exists invicta_customer_vault_events_user_created_idx
  on public.invicta_customer_vault_events (user_id, created_at);

alter table public.invicta_customer_vault_events enable row level security;

-- ─── Customer media items ──────────────────────────────────────────
-- What the customer creates in the media studio (today: images via
-- the platform's configured image providers, lib/ai/image-generator).
-- Kept separate from studio_run_artifacts: these are creations, not
-- job deliverables; the Library surface reads both.
create table if not exists public.invicta_media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('image')),
  prompt text not null,
  uri text,
  provider text,
  model text,
  created_at timestamptz not null default now()
);

comment on table public.invicta_media_items is
  'Customer media creations (Dec 27, 2026): images generated from the Library create surface, with the prompt and the serving provider/model recorded — the same receipt convention as chat turns and jobs.';

create index if not exists invicta_media_items_user_created_idx
  on public.invicta_media_items (user_id, created_at desc);

alter table public.invicta_media_items enable row level security;
