-- Phase 3.2 fix (2026-12-02): the public inquiry routes insert
-- inquiry_type 'program_inquiry' (apps/marketing/app/api/program-inquiry)
-- and 'website_inquiry' (apps/marketing/app/api/inquiry), but the
-- inquiries_inquiry_type_check constraint created by
-- 20260128000001_barber_apprenticeship_system.sql only allowed
-- ('apprentice', 'host_shop'). Every program/website inquiry insert died
-- on ERROR 23514 and public.inquiries stayed at 0 rows (proven live
-- 2026-12-01 with a service-role probe insert). Extend the check to the
-- full set of inquiry_type writers. No rows are changed by this
-- migration; existing 'apprentice'/'host_shop' rows remain valid.
ALTER TABLE public.inquiries DROP CONSTRAINT IF EXISTS inquiries_inquiry_type_check;

ALTER TABLE public.inquiries
  ADD CONSTRAINT inquiries_inquiry_type_check
  CHECK (inquiry_type IN ('apprentice', 'host_shop', 'program_inquiry', 'website_inquiry'));
