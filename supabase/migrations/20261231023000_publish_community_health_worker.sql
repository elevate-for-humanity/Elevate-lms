-- Publish the Community Health Worker (CHW) Certification program.
--
-- Owner ruling (Dec 30, 2026): "go ahead and push the community worker."
-- The authored program record (data/programs/community-health-worker.ts,
-- slug 'chw-cert', $3,800) is registered in data/programs/index.ts by the
-- same change; this migration creates the public.programs row the public
-- catalog (lib/programs/public-programs-page.ts, database-driven) and the
-- program page loader (lib/programs/load-program-page.ts, which 404s when
-- no published + active row exists) require.
--
-- Safe to re-run: an existing row is force-published in place; the insert
-- only fires when no row carries the slug.

UPDATE public.programs
SET
  published       = true,
  is_active       = true,
  status          = 'published',
  price           = 3800.00,
  total_cost      = 3800.00,
  tuition         = 3800.00,
  funding_eligible = true,
  updated_at      = now()
WHERE slug = 'chw-cert';

INSERT INTO public.programs (
  id,
  slug,
  title,
  short_description,
  description,
  category,
  duration_weeks,
  estimated_weeks,
  credential,
  price,
  total_cost,
  tuition,
  funding_eligible,
  published,
  is_active,
  status,
  delivery_model,
  image_url,
  created_at,
  updated_at
)
SELECT
  '5650a2b8-b032-4eef-a7c2-db535f16bfdb',
  'chw-cert',
  'Community Health Worker (CHW) Certification',
  'Indiana CHW certification in 8–10 weeks. Bridge community health, outreach, and care navigation careers.',
  'Indiana CHW certification in 8–10 weeks. Bridge community health, outreach, and care navigation careers. WIOA and Workforce Ready Grant funding available for eligible Indiana residents. Self-pay available.',
  'Healthcare & Human Services',
  9,
  9,
  'Indiana Community Health Worker Certificate',
  3800.00,
  3800.00,
  3800.00,
  true,
  true,
  true,
  'published',
  'internal_lms',
  '/images/pexels/medical-assistant.webp',
  now(),
  now()
WHERE NOT EXISTS (SELECT 1 FROM public.programs WHERE slug = 'chw-cert');
