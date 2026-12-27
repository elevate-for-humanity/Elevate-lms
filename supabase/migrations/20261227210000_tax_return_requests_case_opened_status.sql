-- Supersonic Door B: the inquiry converter's missing schema half (Dec 27, 2026).
--
-- The Door B converter (apps/marketing/app/api/tax/office/preparation,
-- action convert_inquiry) finishes by setting the inquiry's
-- tax_return_requests.status to 'case_opened', but the status check
-- created in 20260610000002_tax_marketplace_request_tables never
-- included that value. Every conversion therefore failed on its final
-- write — after the tax_clients case row had already been created —
-- for every office, including the owner's. This migration widens the
-- check to the converter's full vocabulary.
--
-- It also adds the data-layer idempotency backstop for converted
-- inquiries: at most one professional-inquiry case may exist per
-- inquiry, so a retry after a mid-flow failure can never stack up
-- duplicate clients while the converter re-stamps the inquiry.

alter table public.tax_return_requests
  drop constraint if exists tax_return_requests_status_check;

alter table public.tax_return_requests
  add constraint tax_return_requests_status_check
  check (status in ('queued', 'submitted', 'in_review', 'filed', 'rejected', 'cancelled', 'case_opened'));

create unique index if not exists tax_clients_professional_inquiry_uidx
  on public.tax_clients ((import_metadata ->> 'inquiryId'))
  where import_metadata ->> 'source' = 'professional_inquiry'
    and import_metadata ->> 'inquiryId' is not null;
