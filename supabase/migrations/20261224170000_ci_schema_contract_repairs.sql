-- Schema contract repairs (Dec 24, 2026, gate train) — code already live-bound
-- in main references columns/tables that were never migrated:
--   * certiport_exam_requests.selection_id / enrollment_id (verified exam
--     checkout revalidation, apps/marketing certiport-exam request route)
--   * exam_course_targets + exam_voucher_products (Admin exam-verification
--     catalogue, apps/admin testing exam-verification route — GET selects
--     and POST inserts define the full column contract below)
--   * compliance_events ledger columns (lib/ai/compliance-ledger.ts —
--     ZORA's signed event ledger)
-- Additive only; new tables are service-role administered like the rest of
-- the testing catalogue (Admin API routes use the admin client after their
-- own admin/testing-center guards).

alter table public.certiport_exam_requests
  add column if not exists selection_id uuid,
  add column if not exists enrollment_id uuid;

create table if not exists public.exam_course_targets (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null,
  course_id uuid not null,
  credential_id uuid not null,
  source_version text not null,
  provider text not null,
  exam_code text not null,
  exam_version text not null,
  language text not null,
  exam_name text not null,
  delivery_channel text not null,
  country text not null,
  allow_external boolean not null default false,
  requires_voucher boolean not null default true,
  official_source text,
  reviewed_at timestamptz,
  reviewed_by uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exam_voucher_products (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  vendor_sku text not null,
  exam_keys text[] not null default '{}',
  delivery_channel text not null,
  country text not null,
  product_kind text not null default 'exam_only',
  includes_retake boolean not null default false,
  retail_amount_cents integer not null,
  valid_until timestamptz not null,
  official_source text,
  reviewed_at timestamptz,
  reviewed_by uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.exam_course_targets enable row level security;
alter table public.exam_voucher_products enable row level security;

create policy exam_course_targets_service_role
  on public.exam_course_targets
  for all
  to service_role
  using (true)
  with check (true);

create policy exam_voucher_products_service_role
  on public.exam_voucher_products
  for all
  to service_role
  using (true)
  with check (true);

alter table public.compliance_events
  add column if not exists agent_type text,
  add column if not exists compliance_item_id text,
  add column if not exists task_id text,
  add column if not exists verdict text,
  add column if not exists signature text;
