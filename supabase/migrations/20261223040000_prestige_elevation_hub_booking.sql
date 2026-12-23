-- Prestige Elevation Hub booking (Dec 23, 2026)
--
-- Two distinct booking purposes share this schema:
--   1. Room booking for the Prestige Elevation Coworking Space
--      (120 East Market Street, Suite 560, Indianapolis).
--   2. Client service appointments with students/providers at the hub,
--      so incoming students have clients lined up.
--
-- Everything a visitor sees is configuration: rooms, rates, amenities,
-- photos, services, prices, providers and availability windows are
-- owner-entered rows. NOTHING is seeded here -- no invented rooms,
-- services, prices or people. Empty tables render an honest
-- "not yet configured" state on the public surface.
--
-- All reads/writes go through server routes using the service-role admin
-- client (the appointment-directory pattern), so RLS stays enabled with
-- no public policies. This file is idempotent: it can be re-applied.

create table if not exists public.hub_rooms (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  capacity integer,
  amenities text[] not null default '{}',
  photo_url text,
  hourly_rate_cents integer,
  daily_rate_cents integer,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.hub_room_bookings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hub_rooms(id),
  booker_name text not null,
  booker_email text not null,
  booker_phone text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'confirmed', 'cancelled', 'payment_failed')),
  total_cents integer not null default 0,
  payment_reference text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists hub_room_bookings_room_start_idx
  on public.hub_room_bookings (room_id, start_at);

create table if not exists public.hub_services (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  duration_minutes integer not null,
  price_cents integer,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (duration_minutes > 0)
);

create table if not exists public.hub_providers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  role_label text,
  bio text,
  photo_url text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.hub_provider_services (
  provider_id uuid not null references public.hub_providers(id) on delete cascade,
  service_id uuid not null references public.hub_services(id) on delete cascade,
  primary key (provider_id, service_id)
);

create table if not exists public.hub_availability_windows (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.hub_providers(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);

create index if not exists hub_availability_windows_provider_idx
  on public.hub_availability_windows (provider_id, weekday);

create table if not exists public.hub_service_appointments (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.hub_services(id),
  provider_id uuid not null references public.hub_providers(id),
  client_name text not null,
  client_email text not null,
  client_phone text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'confirmed', 'cancelled', 'payment_failed')),
  total_cents integer not null default 0,
  payment_reference text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists hub_service_appointments_provider_start_idx
  on public.hub_service_appointments (provider_id, start_at);

alter table public.hub_rooms enable row level security;
alter table public.hub_room_bookings enable row level security;
alter table public.hub_services enable row level security;
alter table public.hub_providers enable row level security;
alter table public.hub_provider_services enable row level security;
alter table public.hub_availability_windows enable row level security;
alter table public.hub_service_appointments enable row level security;
