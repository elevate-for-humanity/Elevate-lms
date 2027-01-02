-- WorkOne funding survey tokens were base64url("applicationId:timestamp"):
-- no secret, no expiry, never stored — anyone who learned an application
-- UUID could read the applicant's name from GET /api/surveys/workone/submit
-- and file survey answers for them (apps/admin .../surveys/workone/submit).
-- The send route now mints a random 32-byte token per recipient and stores
-- only its SHA-256 hash here, mirroring the WorkOne progress token pattern
-- (access_token_hash, lib/workone/handoff.ts). The submit route resolves
-- tokens by this hash and enforces the WorkOne access scope
-- (lib/workone/access-scope.ts) on the linked application.
alter table public.workone_survey_responses
  add column if not exists survey_token_hash text;

create unique index if not exists workone_survey_responses_survey_token_hash_key
  on public.workone_survey_responses (survey_token_hash)
  where survey_token_hash is not null;
