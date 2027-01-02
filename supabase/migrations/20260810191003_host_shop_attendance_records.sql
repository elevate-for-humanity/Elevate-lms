-- 20260810191003_host_shop_attendance_records: record of the migration applied to production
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

create table if not exists public.host_shop_attendance_records (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  tenant_id uuid not null,
  placement_id uuid not null references public.apprentice_placements(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  attendance_date date not null,
  status text not null check (status in ('present', 'absent', 'excused', 'late')),
  notes text,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (placement_id, attendance_date)
);
create index if not exists idx_host_shop_attendance_partner_date on public.host_shop_attendance_records(partner_id, attendance_date desc);
create index if not exists idx_host_shop_attendance_shop_date on public.host_shop_attendance_records(shop_id, attendance_date desc);
create index if not exists idx_host_shop_attendance_student_date on public.host_shop_attendance_records(student_id, attendance_date desc);
alter table public.host_shop_attendance_records enable row level security;
comment on table public.host_shop_attendance_records is 'Host-shop attendance records validated against active apprentice placements. Service-role API access only unless explicit RLS policies are added.';
