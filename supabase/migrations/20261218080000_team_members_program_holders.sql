-- Add verified program holders to the public team roster (team_members).
--
-- Source records (verified 2026-12-18, production project cuxzzpsyufcewtmicszk):
--   public.program_holders — status active/approved with mou_signed = true
--   public.program_holder_programs — program assignments per holder
--   public.profiles — Shawndra Quinn's uploaded avatar (headshot)
--
-- Bios are role summaries built only from the verified program-holder
-- records above (name, organization, program assignments) — the same text
-- as the static roster in data/team.ts. No bio text beyond those records
-- exists in the repo or in profile data, and bios for real people must not
-- be fabricated. Fuller bios and portraits are owner inputs.
--
-- Idempotent: each insert is skipped when a team_members row with the same
-- name already exists. This migration does not touch any existing row.

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Nicole Newton',
  'Program Holder — Achieve Training Institute',
  'Certified Nursing Assistant (CNA) Programs',
  'Nicole Newton leads Achieve Training Institute, Elevate for Humanity''s program holder for Certified Nursing Assistant (CNA) programs.', null, null, 13, true
where not exists (select 1 from public.team_members where name = 'Nicole Newton');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Doreen Hawkins',
  'Program Holder — Life Coach & Peer Support',
  'Life Coach & Peer Support Programs',
  'Doreen Hawkins is Elevate for Humanity''s program holder for Life Coach and Peer Support programs.', null, null, 14, true
where not exists (select 1 from public.team_members where name = 'Doreen Hawkins');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Shawndra Quinn, RN',
  'Program Holder — Enchanted Hearts Training Institute',
  'Healthcare Programs (CNA, QMA, Home Health Aide)',
  'Shawndra Quinn, RN, leads Enchanted Hearts Training Institute, Elevate for Humanity''s program holder for healthcare programs including CNA, QMA, and Home Health Aide.',
  'https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/avatars/44f2d0cb-c966-401c-83e7-6e231fd6cb63/profile-baa61316-559e-441f-aa82-71774fe5ba87.jpg',
  'https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/avatars/44f2d0cb-c966-401c-83e7-6e231fd6cb63/profile-baa61316-559e-441f-aa82-71774fe5ba87.jpg',
  15, true
where not exists (select 1 from public.team_members where name = 'Shawndra Quinn, RN');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Tanesha Anderson',
  'Program Holder — Healthcare Programs',
  'Healthcare Programs (CNA, Dental Assistant, EKG Technician)',
  'Tanesha Anderson is Elevate for Humanity''s program holder for healthcare programs, including CNA, Dental Assistant, and EKG Technician.', null, null, 16, true
where not exists (select 1 from public.team_members where name = 'Tanesha Anderson');
