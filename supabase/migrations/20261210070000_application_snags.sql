-- Dec 10, 2026 (application snags, slice 2): durable staff-visible record
-- of every application/onboarding stall the convergence reconciler finds.
--
-- Slice 1 (fix/application-snags-convergence-core) classifies snags and
-- surfaces them per run (PARIS observation + one deduped staff alert), but
-- a per-run alert is not a list staff can work from. This table is that
-- list: the reconciler upserts one row per snag (dedupe_key is the
-- identity), stamps last_seen_at on every run that still sees it, and
-- stamps resolved_at when a run no longer sees it. The admin staff list
-- at /operations/snags reads the open rows (resolved_at is null) grouped
-- by owner.
--
-- Access: service-role only. RLS is enabled with no policies, and table
-- privileges are revoked from anon/authenticated, so no client session can
-- read or write snags. Staff read them through the admin app, which uses
-- the service-role client behind an admin role check. A snag row is an
-- operational record about a stalled application; it never gates the
-- applicant (unknown facts stay advisory, per the convergence design).

create table public.application_snags (
  dedupe_key text primary key,
  role text not null,
  subject_id text not null,
  blocker text not null,
  owner text not null check (owner in ('applicant', 'staff', 'system')),
  next_step text not null,
  severity text not null default 'advisory',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  constraint application_snags_dedupe_key_nonempty check (btrim(dedupe_key) <> ''),
  constraint application_snags_subject_id_nonempty check (btrim(subject_id) <> ''),
  constraint application_snags_blocker_nonempty check (btrim(blocker) <> ''),
  constraint application_snags_next_step_nonempty check (btrim(next_step) <> ''),
  constraint application_snags_metadata_object check (jsonb_typeof(metadata) = 'object')
);

comment on table public.application_snags is
  'Open application/onboarding stalls found by the convergence reconciler, one row per dedupe_key. Service-role only; staff read open rows at /operations/snags. resolved_at is stamped when a reconciler run no longer sees the snag.';

-- The staff list reads open snags oldest-first, grouped by owner.
create index application_snags_open_owner_first_seen_idx
  on public.application_snags (owner, first_seen_at)
  where resolved_at is null;

create index application_snags_role_subject_idx
  on public.application_snags (role, subject_id);

alter table public.application_snags enable row level security;
revoke all on public.application_snags from anon, authenticated;
grant all on public.application_snags to service_role;
