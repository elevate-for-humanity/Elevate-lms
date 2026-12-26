// Align the fleet runtime config's ULTIMATE_LEARNER_RUNTHROUGH_URL
// with the serving endpoint (platform note, Dec 26, 2026): the
// course-QA repoint moved all 8 live Cloud Run job templates to the
// serving revision's tag URL and released the course-qa tag, but the
// fleet's deploy machinery can re-apply job templates from its
// runtime config (Secret Manager: elevate-<component>-runtime-config,
// loaded by runtime-config.mjs loadGoogleConfig). If that config
// still holds the old course-qa URL, a future redeploy drifts a
// template back to a released tag — and the cost tripwire would not
// see it (it watches warmth, not env values).
//
// This aligner runs ONLY inside the workflow (WIF-authenticated): it
// reads each component's config in memory, changes exactly one key,
// validates the whole config with the fleet's own validateConfig,
// writes a new secret version, and reads back. It prints per-component
// dispositions and the aligned value's host only — never any other
// config value.
import { google, googleFailureCode, PROJECT, COMPONENTS, configSecret, validateConfig } from './runtime-config.mjs';

const NEW_URL = 'https://sc-e3039f23-5a3aecc6---elevate-studio-browser-aabnh2y32a-uc.a.run.app/learner/runthrough';
const KEY = 'ULTIMATE_LEARNER_RUNTHROUGH_URL';

const results = [];
let failed = false;
for (const component of COMPONENTS) {
  const secret = configSecret(component);
  let raw;
  try {
    raw = google(['secrets', 'versions', 'access', 'latest', '--secret', secret, '--project', PROJECT]);
  } catch (error) {
    const code = error?.code ?? googleFailureCode('');
    if (code === 'not_found') { results.push({ component, disposition: 'config-absent' }); continue; }
    results.push({ component, disposition: 'read-failed', code });
    failed = true;
    continue;
  }
  let config;
  try { config = JSON.parse(raw); } catch { results.push({ component, disposition: 'config-unparseable' }); failed = true; continue; }
  const current = config?.runtimeEnvironment?.[KEY];
  if (current === undefined) { results.push({ component, disposition: 'key-absent' }); continue; }
  if (current === NEW_URL) { results.push({ component, disposition: 'already-aligned' }); continue; }
  config.runtimeEnvironment[KEY] = NEW_URL;
  try { validateConfig(config, component); } catch (error) {
    results.push({ component, disposition: 'validation-failed', code: String(error?.message ?? error).slice(0, 120) });
    failed = true;
    continue;
  }
  try {
    google(['secrets', 'versions', 'add', secret, '--project', PROJECT, '--data-file=-'], JSON.stringify(config));
  } catch (error) {
    results.push({ component, disposition: 'write-failed', code: error?.code ?? 'unknown' });
    failed = true;
    continue;
  }
  // Read back and verify exactly the one key.
  try {
    const back = JSON.parse(google(['secrets', 'versions', 'access', 'latest', '--secret', secret, '--project', PROJECT]));
    const value = back?.runtimeEnvironment?.[KEY];
    if (value !== NEW_URL) { results.push({ component, disposition: 'readback-mismatch' }); failed = true; continue; }
    results.push({ component, disposition: 'aligned', host: new URL(value).hostname });
  } catch (error) {
    results.push({ component, disposition: 'readback-failed', code: error?.code ?? 'unknown' });
    failed = true;
  }
}
console.log(JSON.stringify({ key: KEY, target: NEW_URL, results }, null, 2));
if (failed) process.exit(1);
