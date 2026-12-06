-- Publish the Financial Literacy/Bookkeeping program (slug: bookkeeping).
--
-- Root cause: the program exists in the internal catalog and in
-- data/programs/bookkeeping.ts, but its public `programs` row was left
-- unpublished, so it never reached the /programs catalog, the sitemap, or
-- the program page. Owner direction (2026-12-06): the program is offered,
-- its public display name is "Financial Literacy/Bookkeeping", and the
-- WorkOne-funded cohort runs 6 weeks at the FAA tuition of $4,925
-- ($50 registration / $4,600 tuition / $275 books and supplies — tuition is
-- carried on the program page and application, not on this catalog row).
--
-- Mirrors the upsert pattern of 20260623000001_publish_all_active_programs.
-- Safe to re-run: INSERT ... ON CONFLICT DO UPDATE.

INSERT INTO public.programs (
  slug, title, short_description, description, category,
  estimated_weeks, credential_name, image_url,
  published, is_active, status, wioa_approved,
  created_at, updated_at
) VALUES (
  'bookkeeping',
  'Financial Literacy/Bookkeeping',
  'Financial literacy and bookkeeping training with QuickBooks Online, payroll, and financial reporting — prepare for bookkeeping and accounting clerk roles.',
  'Financial Literacy/Bookkeeping prepares learners for Bookkeeping, Accounting, and Auditing Clerk roles. Training covers double-entry bookkeeping, chart of accounts, accounts payable and receivable, bank reconciliation, payroll, financial statements, Excel for accounting, and QuickBooks Online, with preparation for the Intuit Certified Bookkeeping Professional credential.',
  'business',
  6,
  'Intuit Certified Bookkeeping Professional',
  '/images/pages/bookkeeping.jpg',
  true, true, 'published', true,
  now(), now()
)
ON CONFLICT (slug) DO UPDATE SET
  title             = EXCLUDED.title,
  short_description = EXCLUDED.short_description,
  description       = EXCLUDED.description,
  category          = EXCLUDED.category,
  estimated_weeks   = EXCLUDED.estimated_weeks,
  credential_name   = EXCLUDED.credential_name,
  image_url         = COALESCE(NULLIF(public.programs.image_url, ''), EXCLUDED.image_url),
  published         = true,
  is_active         = true,
  status            = 'published',
  wioa_approved     = true,
  updated_at        = now();

-- Verify after applying:
-- SELECT slug, title, category, estimated_weeks, published, is_active, status
-- FROM public.programs WHERE slug = 'bookkeeping';
