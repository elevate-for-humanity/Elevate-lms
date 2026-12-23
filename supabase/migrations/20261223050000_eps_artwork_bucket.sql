-- Public storage bucket for the EPS-approved artwork served on the Supersonic
-- Fast Cash bank-products page (/tax-software/bank-products). The artwork PDFs
-- are EPS Financial's own approved print materials, uploaded unmodified.
-- Idempotent — safe to run even if the bucket already exists.
insert into storage.buckets (id, name, public, allowed_mime_types)
values ('eps-artwork', 'eps-artwork', true, array['application/pdf'])
on conflict (id) do nothing;
