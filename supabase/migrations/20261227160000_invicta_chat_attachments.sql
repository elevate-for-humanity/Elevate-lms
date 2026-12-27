-- Invicta chat attachments (gap build-out, Dec 27, 2026).
--
-- File/image input on the customer chat surface:
-- 1. A private storage bucket, invicta-chat-attachments, holding the
--    bytes customers attach to chat messages. Private, like every
--    other customer-content bucket; the platform reads and writes it
--    with the service role only, and a customer only ever reaches
--    their own files through the session-scoped attachments route.
-- 2. invicta_chat_attachments — one row per attachment: owner, the
--    chat message it rode with (linked when the message is sent),
--    storage path, name/mime/size, kind (image | file), and the
--    context the chat turn actually receives — for an image, the
--    governed vision model's description; for a document, its
--    extracted text. Both are run through the consumer-chat
--    moderation filter at upload time, before the row exists, so
--    nothing unmoderated can ride a turn. Service-role only (RLS on,
--    no public policies), like the platform's other internal ledgers.

insert into storage.buckets (id, name, public)
values ('invicta-chat-attachments', 'invicta-chat-attachments', false)
on conflict (id) do nothing;

create table if not exists public.invicta_chat_attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid null references public.invicta_chat_messages(id) on delete set null,
  storage_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  kind text not null check (kind in ('image', 'file')),
  context_text text,
  vision_model text,
  created_at timestamptz not null default now()
);

comment on table public.invicta_chat_attachments is
  'Customer chat attachments (Dec 27, 2026): bytes in the private invicta-chat-attachments bucket; context_text is the moderated vision description (image) or extracted text (file) the chat turn receives.';

create index if not exists invicta_chat_attachments_user_created_idx
  on public.invicta_chat_attachments (user_id, created_at);

alter table public.invicta_chat_attachments enable row level security;
