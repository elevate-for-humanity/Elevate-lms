-- Prestige Elevation Hub operator dashboard (Dec 24, 2026)
--
-- Paul McIntosh's operator dashboard is assembled from independently
-- granted modules. Elizabeth assigns the grants; every change is logged.
-- The NDA is a required form: granted modules do not activate until the
-- current NDA version is signed. The earnings table is Paul's own pay
-- ledger only; paid markings are made from Elizabeth's finance side.
--
-- All access runs through server routes using the service-role admin
-- client, matching the hub booking schema pattern. RLS is enabled and
-- only service_role policies are created.

create table if not exists public.operator_module_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  module_key text not null,
  granted boolean not null default false,
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, module_key)
);

create index if not exists operator_module_grants_user_idx
  on public.operator_module_grants (user_id, granted);

create table if not exists public.operator_module_grant_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  module_key text not null,
  action text not null check (action in ('granted', 'revoked')),
  actor_user_id uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists operator_module_grant_events_user_created_idx
  on public.operator_module_grant_events (user_id, created_at desc);

create table if not exists public.operator_nda_signatures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  agreement_key text not null,
  agreement_version text not null,
  content_sha256 text not null,
  signer_name text not null,
  signature_data text not null,
  signed_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists operator_nda_signatures_user_version_idx
  on public.operator_nda_signatures (user_id, agreement_key, agreement_version, signed_at desc);

create table if not exists public.operator_earnings_entries (
  id uuid primary key default gen_random_uuid(),
  operator_user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('recruiting', 'holder')),
  enrollment_id uuid not null references public.program_enrollments(id) on delete cascade,
  student_user_id uuid references public.profiles(id) on delete set null,
  student_name text not null,
  event_label text not null,
  event_date timestamptz not null,
  amount_cents integer not null check (amount_cents >= 0),
  status text not null default 'accrued' check (status in ('accrued', 'payable', 'paid')),
  paid_at timestamptz,
  paid_by uuid references public.profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operator_user_id, kind, enrollment_id)
);

create index if not exists operator_earnings_entries_operator_date_idx
  on public.operator_earnings_entries (operator_user_id, event_date desc);

alter table public.operator_module_grants enable row level security;
alter table public.operator_module_grant_events enable row level security;
alter table public.operator_nda_signatures enable row level security;
alter table public.operator_earnings_entries enable row level security;

drop policy if exists "Service role full access operator_module_grants" on public.operator_module_grants;
create policy "Service role full access operator_module_grants"
  on public.operator_module_grants for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

drop policy if exists "Service role full access operator_module_grant_events" on public.operator_module_grant_events;
create policy "Service role full access operator_module_grant_events"
  on public.operator_module_grant_events for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

drop policy if exists "Service role full access operator_nda_signatures" on public.operator_nda_signatures;
create policy "Service role full access operator_nda_signatures"
  on public.operator_nda_signatures for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

drop policy if exists "Service role full access operator_earnings_entries" on public.operator_earnings_entries;
create policy "Service role full access operator_earnings_entries"
  on public.operator_earnings_entries for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- Initial grant set for Paul McIntosh, per Elizabeth's direction on
-- Dec 24, 2026, as amended by her that morning: broad operations
-- visibility; financial amounts other than his own earnings and her
-- personal/protected information stay withheld and have no module keys.
-- The seed is keyed by his profile email so it remains a no-op in an
-- environment where his profile is absent.
with paul as (
  select id
  from public.profiles
  where lower(email) = lower('pmcintosh0687@gmail.com')
  order by created_at asc
  limit 1
), modules(module_key) as (
  values
    ('hub_operations'),
    ('hub_totals'),
    ('hub_promotion'),
    ('website'),
    ('applications'),
    ('vouchers'),
    ('program_holders'),
    ('sites_oversight'),
    ('students'),
    ('mail_calendar'),
    ('earnings')
)
insert into public.operator_module_grants (user_id, module_key, granted, granted_by)
select paul.id, modules.module_key, true, null
from paul cross join modules
on conflict (user_id, module_key) do update
  set granted = true,
      updated_at = now();

with paul as (
  select id
  from public.profiles
  where lower(email) = lower('pmcintosh0687@gmail.com')
  order by created_at asc
  limit 1
), modules(module_key) as (
  values
    ('hub_operations'),
    ('hub_totals'),
    ('hub_promotion'),
    ('website'),
    ('applications'),
    ('vouchers'),
    ('program_holders'),
    ('sites_oversight'),
    ('students'),
    ('mail_calendar'),
    ('earnings')
)
insert into public.operator_module_grant_events (user_id, module_key, action, actor_user_id, note)
select paul.id, modules.module_key, 'granted', null,
       'Initial grant set per owner direction Dec 24, 2026 (as amended)'
from paul cross join modules
where not exists (
  select 1
  from public.operator_module_grant_events events
  where events.user_id = paul.id
    and events.module_key = modules.module_key
    and events.note = 'Initial grant set per owner direction Dec 24, 2026 (as amended)'
);
