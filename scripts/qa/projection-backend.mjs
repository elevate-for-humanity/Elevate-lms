import assert from 'node:assert/strict';

// PR probes inspect synthetic, RLS-protected rows with a public key only.
// The fixed QA origin cannot be overridden by production runtime variables.
export function projectionBackend(env, defaultProductionOrigin) {
  const qa = env.CI_SUPABASE_PROJECTION_QA === 'true';
  const base = qa ? 'https://isdgjcdabhxxozarmxta.supabase.co'
    : defaultProductionOrigin || env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  const key = qa ? env.CI_SUPABASE_PROJECTION_KEY : env.SUPABASE_SERVICE_ROLE_KEY;
  assert.ok(base && key, 'Supabase projection verification credentials are required');
  if (qa) {
    let legacyRole;
    try { legacyRole = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; }
    catch { /* Publishable keys are not JWTs. */ }
    assert.ok(key.startsWith('sb_publishable_') || legacyRole === 'anon',
      'QA projection requires a publishable or legacy anon key');
  }
  return {qa, base, key, headers: qa ? {apikey: key} : {apikey: key, Authorization: 'Bearer ' + key}};
}
