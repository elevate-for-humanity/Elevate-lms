-- 20260924090234_image_moderation_reviews: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

create table if not exists public.image_moderation_reviews (
 id uuid primary key default gen_random_uuid(),
 owner_user_id uuid references auth.users(id) on delete set null,
 entity_type text not null,
 entity_id uuid,
 image_url text not null,
 status text not null check (status in ('approved','rejected','manual_review')),
 reason text,
 checks jsonb not null default '{}'::jsonb,
 reviewed_by text not null default 'system',
 reviewed_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);
create index if not exists image_moderation_reviews_owner_idx on public.image_moderation_reviews(owner_user_id,created_at desc);
alter table public.image_moderation_reviews enable row level security;
create policy "users_read_own_image_reviews" on public.image_moderation_reviews for select to authenticated using (owner_user_id=auth.uid());
