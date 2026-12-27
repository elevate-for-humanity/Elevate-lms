-- Invicta universal chat (owner ruling, Dec 27, 2026).
--
-- 1. invicta_chat_messages.meta — the per-turn serving record for the
--    customer chat: which mode answered (general/domain), which
--    provider and model served the turn, which owned tier served an
--    owned turn, whether web search was used and by which provider,
--    and whether the turn was an owned-engine fallback. Transparency
--    is the receipt: no silent substitution is possible when every
--    turn carries its own serving record.
-- 2. invicta_chat_moderation_events — the log for the consumer-chat
--    blocking filter (lib/invicta/chat-moderation.ts). One row per
--    block: user, direction (inbound customer message / outbound
--    model reply), category, the rule that fired, and a short excerpt
--    of the blocked text for review. Service-role only (RLS on, no
--    public policies), like the platform's other internal ledgers.

alter table public.invicta_chat_messages
  add column if not exists meta jsonb not null default '{}'::jsonb;

comment on column public.invicta_chat_messages.meta is
  'Per-turn serving record for studio replies: mode, provider, model, owned tier, search use, fallback marker. Written by the chat route from the answer receipt; customer messages carry {}.';

create table if not exists public.invicta_chat_moderation_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound')),
  category text not null,
  rule text,
  excerpt text,
  created_at timestamptz not null default now()
);

comment on table public.invicta_chat_moderation_events is
  'Consumer-chat moderation log (Dec 27, 2026): one row per blocked chat text, with category and rule. Excerpt is capped at 200 chars by the writer.';

create index if not exists invicta_chat_moderation_events_user_created_idx
  on public.invicta_chat_moderation_events (user_id, created_at);

alter table public.invicta_chat_moderation_events enable row level security;
