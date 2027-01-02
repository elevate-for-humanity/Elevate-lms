-- Sweep 2 (unfinished-code pass D, F56): the partner document-upload page
-- /partner-upload/[token] resolved its "token" against
-- partners.onboarding_step — a shared workflow-step label ('documents',
-- 'profile', 'not_started') — while the upload API requires a 32-128
-- character token, so no partner could ever use the link and no per-partner
-- link could exist. Give partners a dedicated upload token, minted on
-- demand by POST /api/admin/partners/[id]/upload-link, mirroring the
-- dedicated credential_share_links.token pattern behind /c/[token].
alter table public.partners
  add column if not exists upload_token text;

create unique index if not exists partners_upload_token_key
  on public.partners (upload_token)
  where upload_token is not null;
