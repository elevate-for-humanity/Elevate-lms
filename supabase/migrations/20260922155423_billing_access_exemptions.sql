-- 20260922155423_billing_access_exemptions: record of the migration applied to production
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

-- Temporary, auditable access exceptions do not alter or forgive an invoice.
-- They delay only the login/session hold until the approved expiration time.

create table if not exists public.billing_access_exemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  reason text not null,
  status text not null default 'active' check (status in ('active', 'expired', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > starts_at)
);

create index if not exists billing_access_exemptions_user_active_idx
  on public.billing_access_exemptions (user_id, expires_at desc)
  where status = 'active';

alter table public.billing_access_exemptions enable row level security;
revoke all on public.billing_access_exemptions from anon, authenticated;

insert into public.billing_access_exemptions (user_id, starts_at, expires_at, reason)
select
  profile.id,
  timestamptz '2026-09-20 00:00:00-04',
  timestamptz '2026-10-05 00:00:00-04',
  'Sponsor-approved two-week tuition access grace period for Jordan White.'
from public.profiles profile
where lower(profile.email) = lower('jbwhite888@icloud.com')
  and not exists (
    select 1
    from public.billing_access_exemptions existing
    where existing.user_id = profile.id
      and existing.status = 'active'
      and existing.expires_at = timestamptz '2026-10-05 00:00:00-04'
  );

comment on table public.billing_access_exemptions is
  'Auditable, time-limited exceptions to overdue-invoice login enforcement. Invoices remain due and visible.';
