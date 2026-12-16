-- Admin/Store shell audit fixes (2026-12-12). Additive only; not applied to
-- production by this change. RLS enabled on the one new table.

-- Page builder meta fields + archived status on website_pages.
alter table public.website_pages add column if not exists meta_title text;
alter table public.website_pages add column if not exists meta_desc text;
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'website_pages_status_check') then
    alter table public.website_pages drop constraint website_pages_status_check;
    alter table public.website_pages add constraint website_pages_status_check
      check (status in ('draft', 'published', 'archived'));
  end if;
end $$;

-- Workforce cases: fields the Admin page renders/creates.
alter table public.workforce_board_cases add column if not exists participant_name text;
alter table public.workforce_board_cases add column if not exists subject text;
alter table public.workforce_board_cases add column if not exists priority text not null default 'medium';

-- Delegates: role scope, expiry, revocation audit.
alter table public.delegates add column if not exists role text not null default 'delegate';
alter table public.delegates add column if not exists expires_at timestamptz;
alter table public.delegates add column if not exists revoked_at timestamptz;
alter table public.delegates add column if not exists granted_by uuid;

-- Evaluation studio: task definition fields + queue review decision.
alter table public.evaluation_tasks add column if not exists name text;
alter table public.evaluation_tasks add column if not exists slug text;
alter table public.evaluation_tasks add column if not exists domain text;
alter table public.evaluation_tasks add column if not exists category text;
alter table public.evaluation_tasks add column if not exists objective text;
alter table public.evaluation_tasks add column if not exists description text;
alter table public.ai_eval_results add column if not exists review_status text;
alter table public.ai_eval_results add column if not exists reviewed_by uuid;
alter table public.ai_eval_results add column if not exists reviewed_at timestamptz;

-- employer_partnerships is referenced by governed routing SQL and three
-- pages but never created in repo SQL; create idempotently so fresh
-- environments match the assumed live shape.
create table if not exists public.employer_partnerships (
  id uuid primary key default gen_random_uuid(),
  employer_id uuid not null references public.employers(id) on delete cascade,
  program_id uuid not null references public.programs(id) on delete cascade,
  status text not null default 'pending',
  partnership_type text,
  start_date date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employer_id, program_id)
);
alter table public.employer_partnerships enable row level security;
drop policy if exists employer_partnerships_admin_all on public.employer_partnerships;
create policy employer_partnerships_admin_all on public.employer_partnerships
  for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'super_admin', 'staff')))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'super_admin', 'staff')));

alter table public.marketplace_products add column if not exists price_cents bigint;
