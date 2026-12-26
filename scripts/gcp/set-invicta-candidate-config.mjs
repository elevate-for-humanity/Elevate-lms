// Enable the Invicta customer-candidate lane for the QA owner only
// (owner order, Dec 26, 2026 — "run the customer build now"): sets
// INVICTA_CUSTOMER_CANDIDATE_ENABLED=true and
// INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS=<the one workspace-ready QA
// owner> in the runtime configs of the two components that read the
// gate — marketing (the customer jobs route) and admin (the studio
// step drain). Follows the aligner pattern exactly: runs ONLY inside
// the workflow (WIF), reads each config in memory, changes exactly
// these two keys, validates with the fleet's validateConfig, writes
// a new secret version, reads back. Prints dispositions and the two
// keys' read-back values (the flag and the allowlisted owner id —
// an identifier, not a credential); never prints any other value.
import { google, googleFailureCode, PROJECT, configSecret, validateConfig } from './runtime-config.mjs';

const COMPONENTS_TO_SET = ['marketing', 'admin'];
const KEYS = {
  INVICTA_CUSTOMER_CANDIDATE_ENABLED: 'true',
  INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS: '964dc85a-bce8-4e67-92eb-198ffafb2384',
};

const results = [];
let failed = false;
for (const component of COMPONENTS_TO_SET) {
  const secret = configSecret(component);
  let raw;
  try {
    raw = google(['secrets', 'versions', 'access', 'latest', '--secret', secret, '--project', PROJECT]);
  } catch (error) {
    const code = error?.code ?? googleFailureCode('');
    results.push({ component, disposition: code === 'not_found' ? 'config-absent' : 'read-failed', code });
    failed = true;
    continue;
  }
  let config;
  try { config = JSON.parse(raw); } catch { results.push({ component, disposition: 'config-unparseable' }); failed = true; continue; }
  if (!config.runtimeEnvironment || typeof config.runtimeEnvironment !== 'object') config.runtimeEnvironment = {};
  let changed = false;
  for (const [key, value] of Object.entries(KEYS)) {
    if (config.runtimeEnvironment[key] !== value) { config.runtimeEnvironment[key] = value; changed = true; }
  }
  if (!changed) { results.push({ component, disposition: 'already-set' }); continue; }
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
  try {
    const back = JSON.parse(google(['secrets', 'versions', 'access', 'latest', '--secret', secret, '--project', PROJECT]));
    const readback = {};
    for (const key of Object.keys(KEYS)) readback[key] = back?.runtimeEnvironment?.[key] ?? null;
    const ok = Object.entries(KEYS).every(([key, value]) => readback[key] === value);
    results.push({ component, disposition: ok ? 'set' : 'readback-mismatch', readback });
    if (!ok) failed = true;
  } catch (error) {
    results.push({ component, disposition: 'readback-failed', code: error?.code ?? 'unknown' });
    failed = true;
  }
}
console.log(JSON.stringify({ keys: Object.keys(KEYS), results }, null, 2));
if (failed) process.exit(1);
