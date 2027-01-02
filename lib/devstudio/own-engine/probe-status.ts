/**
 * Retired-provider probe → platform_secrets test_status mapping — pure
 * helper for PR3 (#2524). The probe in
 * lib/devstudio/paris-retired-provider-readiness.ts never contacts the
 * provider, but nothing recorded the outcome, so
 * platform_secrets.OPENHANDS_API_KEY kept test_status/last_tested null.
 * Only 'verified' maps to 'ok'; every unverified outcome maps to 'error'
 * (never 'set'), so a stale key cannot look healthy.
 *
 * Dependency-free on purpose: unit-tested without any credential or network.
 */
export function retiredProbeTestStatus(probe: {
  verified: boolean;
  status?: string;
}): 'ok' | 'error' {
  return probe.verified ? 'ok' : 'error';
}
