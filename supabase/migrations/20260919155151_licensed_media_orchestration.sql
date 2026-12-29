-- 20260919155151_licensed_media_orchestration: record of the migration applied to production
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

-- Durable licensed-media provenance and lesson matching for the canonical
-- Course Builder. Provider credentials and temporary download URLs are never
-- stored here; those remain in the server-side secret vault/provider API.

create table if not exists public.licensed_media_entitlements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('envato')),
  provider_item_id text not null,
  purchase_code text,
  title text not null,
  item_url text,
  thumbnail_url text,
  category text,
  license_type text,
  purchased_at timestamptz,
  license_document_url text,
  certificate_storage_path text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_item_id)
);

create table if not exists public.course_lesson_media_matches (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  lesson_id uuid not null references public.course_lessons(id) on delete cascade,
  entitlement_id uuid not null references public.licensed_media_entitlements(id) on delete restrict,
  media_asset_id uuid references public.media_assets(id) on delete set null,
  course_video_id uuid references public.course_videos(id) on delete set null,
  search_query text not null,
  match_score numeric(5,4) not null check (match_score between 0 and 1),
  match_reasons jsonb not null default '[]'::jsonb,
  status text not null default 'suggested'
    check (status in ('suggested','approved','rejected','attached','failed')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  attached_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lesson_id, entitlement_id)
);

create index if not exists licensed_media_entitlements_org_provider_idx
  on public.licensed_media_entitlements (org_id, provider, purchased_at desc);
create index if not exists course_lesson_media_matches_course_status_idx
  on public.course_lesson_media_matches (course_id, status, match_score desc);
create index if not exists course_lesson_media_matches_lesson_idx
  on public.course_lesson_media_matches (lesson_id, match_score desc);

alter table public.licensed_media_entitlements enable row level security;
alter table public.course_lesson_media_matches enable row level security;

revoke all on table public.licensed_media_entitlements from anon, authenticated;
revoke all on table public.course_lesson_media_matches from anon, authenticated;
grant all on table public.licensed_media_entitlements to service_role;
grant all on table public.course_lesson_media_matches to service_role;

drop trigger if exists licensed_media_entitlements_updated_at on public.licensed_media_entitlements;
create trigger licensed_media_entitlements_updated_at
  before update on public.licensed_media_entitlements
  for each row execute function public.set_updated_at();

drop trigger if exists course_lesson_media_matches_updated_at on public.course_lesson_media_matches;
create trigger course_lesson_media_matches_updated_at
  before update on public.course_lesson_media_matches
  for each row execute function public.set_updated_at();

comment on table public.licensed_media_entitlements is
  'Provider purchase/license evidence available to server-side builders; never stores credentials or expiring download URLs.';
comment on table public.course_lesson_media_matches is
  'Auditable suggested/approved/attached mapping from licensed purchases to canonical course lessons.';
