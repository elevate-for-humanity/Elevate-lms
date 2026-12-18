-- Add verified program holders to the public team roster (team_members).
--
-- Source records (verified 2026-12-18, production project cuxzzpsyufcewtmicszk):
--   public.program_holders — status active/approved with mou_signed = true
--   public.program_holder_programs — program assignments per holder
--   public.profiles — Shawndra Quinn's uploaded avatar (headshot)
--
-- Bios are intentionally left NULL: no bio text exists in the repo or in
-- profile data for these holders, and bios for real people must not be
-- fabricated. Bios and portraits are owner inputs; the public page renders
-- name, organization, and role until they are supplied.
--
-- Idempotent: each insert is skipped when a team_members row with the same
-- name already exists. This migration does not touch any existing row.

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Nicole Newton',
  'Program Holder — Achieve Training Institute',
  'Certified Nursing Assistant (CNA) Programs',
  null, null, null, 13, true
where not exists (select 1 from public.team_members where name = 'Nicole Newton');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Doreen Hawkins',
  'Program Holder — Life Coach & Peer Support',
  'Life Coach & Peer Support Programs',
  null, null, null, 14, true
where not exists (select 1 from public.team_members where name = 'Doreen Hawkins');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Shawndra Quinn, RN',
  'Program Holder — Enchanted Hearts Training Institute',
  'Healthcare Programs (CNA, QMA, Home Health Aide)',
  null,
  'https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/avatars/44f2d0cb-c966-401c-83e7-6e231fd6cb63/profile-baa61316-559e-441f-aa82-71774fe5ba87.jpg',
  'https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/avatars/44f2d0cb-c966-401c-83e7-6e231fd6cb63/profile-baa61316-559e-441f-aa82-71774fe5ba87.jpg',
  15, true
where not exists (select 1 from public.team_members where name = 'Shawndra Quinn, RN');

insert into public.team_members (name, title, org_role, bio, image_url, headshot_url, display_order, is_active)
select
  'Tanesha Anderson',
  'Program Holder — Healthcare Programs',
  'Healthcare Programs (CNA, Dental Assistant, EKG Technician)',
  null, null, null, 16, true
where not exists (select 1 from public.team_members where name = 'Tanesha Anderson');
