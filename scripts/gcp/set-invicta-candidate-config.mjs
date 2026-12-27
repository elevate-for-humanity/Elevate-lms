// Enable customer candidate jobs in marketing and admin. The retired QA
// allowlist is removed; per-customer admission still checks access, credit
// receipts and connected-workspace ownership. Read back only these controls.
import { google, googleFailureCode, PROJECT, configSecret, validateConfig } from './runtime-config.mjs';

const COMPONENTS_TO_SET = ['marketing', 'admin'];
const KEYS = {
  INVICTA_CUSTOMER_CANDIDATE_ENABLED: 'true',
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
  if (Object.hasOwn(config.runtimeEnvironment, 'INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS')) {
    delete config.runtimeEnvironment.INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS;
    changed = true;
  }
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
    const ok = Object.entries(KEYS).every(([key, value]) => readback[key] === value) &&
      !Object.hasOwn(back.runtimeEnvironment ?? {}, 'INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS');
    results.push({ component, disposition: ok ? 'set' : 'readback-mismatch', readback });
    if (!ok) failed = true;
  } catch (error) {
    results.push({ component, disposition: 'readback-failed', code: error?.code ?? 'unknown' });
    failed = true;
  }
}
console.log(JSON.stringify({ keys: Object.keys(KEYS), results }, null, 2));
if (failed) process.exit(1);
