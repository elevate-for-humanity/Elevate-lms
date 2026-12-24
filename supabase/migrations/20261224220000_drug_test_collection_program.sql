-- Drug Test Collection — publish the program row so
-- /programs/drug-test-collection resolves.
--
-- Evidence, established with the owner December 24, 2026: the program
-- teaches drug test / specimen collection (DOT urine collection under
-- 49 CFR Part 40, including the collector qualification training and
-- initial proficiency demonstration of 49 CFR 40.33) and files under
-- the occupation Phlebotomists (SOC 31-9097.00) — Indiana Top Jobs
-- ranking 3 (DWD Top Jobs Rankings workbook, 2025 Q4), the
-- ETPL-eligibility threshold for an occupation. Industry credential:
-- DATIA Certified Professional Collector (CPC).
--
-- Price RULED by the owner, December 24, 2026: $4,500 total (see
-- lib/programs/program-pricing.ts, the single ruled price source).
-- The authored public page content lives in
-- data/programs/drug-test-collection.ts; the page loader enriches
-- this published row with that exact-slug static record. No
-- workforce-funding claim is made for this program.

INSERT INTO programs (
  slug, name, title, description, short_description, category, status,
  published, is_active, credential_name, credential_type, delivery_method,
  image_url
)
VALUES (
  'drug-test-collection',
  'Drug Test Collection',
  'Drug Test Collection',
  'Specimen collector training built on 49 CFR Part 40: DOT urine collection procedures, chain of custody, and the five error-free mock collections a collector must pass — preparing students for the DATIA Certified Professional Collector (CPC) credential under the Phlebotomists occupation (SOC 31-9097.00). Total program price $4,500, certification testing included.',
  'Drug test and specimen collector training under 49 CFR Part 40 — DATIA Certified Professional Collector (CPC) preparation. $4,500 total, testing included.',
  'healthcare',
  'active',
  true,
  true,
  'Certified Professional Collector (CPC)',
  'Certification',
  'hybrid',
  '/hero-images/drug-collector-hero.webp'
)
ON CONFLICT (slug) DO NOTHING;
