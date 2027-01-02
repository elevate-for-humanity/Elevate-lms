-- Indeed job postings register (owner order, Dec 30, 2026)
--
-- The owner directed an Indeed employer account for the business
-- (2Exclusive Platinum Cleaning) with posting managed from the Admin
-- dashboard. Indeed offers no open posting API on this account tier:
-- postings are created inside the Indeed employer account, and this
-- table is the platform's register of those postings — one row per
-- posting, carrying the exact text staff paste into Indeed and, once
-- the posting exists there, its live Indeed URL. A row may only be
-- marked 'live' with an indeed_url (enforced in
-- /api/admin/indeed/postings), so the register never claims a posting
-- is on Indeed without the link that proves it.
--
-- Distinct from public.job_postings, which holds partner-employer
-- workforce listings behind /jobs; this register is our own company
-- hiring. All reads/writes go through Admin server routes using the
-- service-role admin client, so RLS stays enabled with no public
-- policies. Idempotent: safe to re-apply.
--
-- The seed row is the Jasper cleaner posting the owner directed and
-- approved on Dec 30, 2026 ($25/hour set by the owner; ad text in
-- ~/workspace/gate-train/jasper-cleaner-ad-20261230.md). It starts as
-- a draft: the AST award is not yet announced, and the posting goes
-- live on Indeed only when staff post it there after the award.

create table if not exists public.indeed_job_postings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  company text not null default '2Exclusive Platinum Cleaning',
  location text not null,
  pay text,
  schedule text,
  description text not null,
  status text not null default 'draft'
    check (status in ('draft', 'live', 'closed')),
  indeed_url text,
  starts_on date,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists indeed_job_postings_status_created_idx
  on public.indeed_job_postings (status, created_at desc);

alter table public.indeed_job_postings enable row level security;

insert into public.indeed_job_postings
  (slug, title, company, location, pay, schedule, description, status, starts_on)
values (
  'part-time-cleaner-jasper-mo',
  'Part-Time Cleaner — Tuesdays',
  '2Exclusive Platinum Cleaning',
  'Jasper, MO',
  '$25/hour',
  'Tuesdays, daytime hours (building open 7:30 a.m.–4:00 p.m.); about 25 hours/month',
  $ad$2Exclusive Platinum Cleaning is hiring a part-time cleaner for a facility in Jasper, Missouri.

The job: One cleaning visit every Tuesday (about 5–6 hours), plus a set of monthly tasks — roughly 25 hours a month total. Periodic work (floor care, windows, high dusting) comes up from time to time and is scheduled separately.

Schedule: Tuesdays, daytime hours (the building is open 7:30 a.m.–4:00 p.m.). The position starts February 1, 2027, on a one-year term.

Pay: $25/hour, paid as a W-2 employee of 2Exclusive LLC-S.

We're looking for someone who:
- Is reliable and works well on their own
- Takes pride in leaving a building spotless
- Has dependable transportation
- Can pass a background check

Cleaning experience is preferred but not required — we train.

To apply: Call (317) 760-7908 or email Elevateforhumanity@www.elevateforhumanity.org with your name, town, and any cleaning experience.$ad$,
  'draft',
  date '2027-02-01'
)
on conflict (slug) do nothing;
