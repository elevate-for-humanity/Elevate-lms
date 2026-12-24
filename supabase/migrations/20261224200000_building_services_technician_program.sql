-- Building Services Technician (RAPIDS occupation 0688CB) — publish the
-- program row so /programs/building-services-technician resolves.
--
-- Evidence: the sponsor's U.S. DOL RAPIDS 2.0 record, observed
-- December 24, 2026, lists Building Services Technician (0688CB) V1,
-- Competency-Based, status Registered under sponsor 2Exclusive LLC-S
-- (RAPIDS registration 2025-IN-132301), 6,000-hour term, 500-hour
-- probationary period, 432 hours of related instruction.
--
-- The authored public page content lives in
-- data/programs/building-services-technician.ts; the page loader enriches
-- this published row with that exact-slug static record. No tuition is set
-- here: the program has no entry in lib/programs/program-pricing.ts (the
-- single ruled price source), and no workforce-funding claim is made.

INSERT INTO programs (
  slug, name, title, description, short_description, category, status,
  published, is_active, credential_name, credential_type, delivery_method,
  image_url
)
VALUES (
  'building-services-technician',
  'Building Services Technician Apprenticeship',
  'Building Services Technician Apprenticeship',
  'Competency-based Building Services Technician apprenticeship (RAPIDS occupation 0688CB): a 6,000-hour term with 432 hours of related instruction and supervised host-site training in the care, upkeep, and repair of multi-story buildings.',
  'Registered competency-based Building Services Technician apprenticeship — 6,000-hour term, 432 RTI hours, supervised host-site training.',
  'trades',
  'active',
  true,
  true,
  'Building Services Technician Certificate',
  'Certificate',
  'in-person',
  '/images/programs/efh-building-tech-hero.jpg'
)
ON CONFLICT (slug) DO NOTHING;
