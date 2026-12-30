-- Licensed media entitlements: allow the Pexels server-API channel.
--
-- Root cause (Dec 30, 2026 line-by-line fix program, item A-23 follow-up):
-- the server-side media acquirer (lib/studio/media-acquisition/worker.ts)
-- works two licensed channels: the Envato held session and the Pexels API
-- (provider 'pexels', sanctioned in lib/studio/media-acquisition/
-- license-record.ts SERVER_LICENSED_PROVIDERS, with the provider's own
-- per-item license record as evidence). The entitlement writer stamps the
-- acquiring channel's provider on the row, but this table's CHECK still
-- allowed only 'envato' from the workspace-only era, so every Pexels
-- acquisition downloaded its asset and then died at the entitlement write
-- (MEDIA_ENTITLEMENT_WRITE_FAILED / licensed_media_entitlements_provider_
-- check) and the scene was parked as browser_channel_required. 34 blocked
-- studio_run_steps carry exactly that error.
--
-- The fix widens the CHECK to the code's exact provider vocabulary —
-- 'envato' and 'pexels', nothing broader. The license-evidence gate in
-- entitlement-writer.ts (assertLicenseEvidence) is unchanged and still
-- fails closed before any write.
--
-- Applied directly to production 2026-12-30 and verified live (constraint
-- definition read back; a marked probe row with provider 'pexels' was
-- inserted and deleted). Idempotent: the platform runner's later pass
-- converges to the same definition.

alter table public.licensed_media_entitlements
  drop constraint if exists licensed_media_entitlements_provider_check;

alter table public.licensed_media_entitlements
  add constraint licensed_media_entitlements_provider_check
  check (provider in ('envato', 'pexels'));
