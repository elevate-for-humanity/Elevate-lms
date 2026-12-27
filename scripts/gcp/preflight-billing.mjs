import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyArtifactUpload } from './preflight-artifact-upload.mjs';

export const BILLING_READ_ATTEMPTS = 3;
export const BILLING_READ_RETRY_MS = 1000;
export const BILLING_READ_TIMEOUT_MS = 8000;
export const BILLING_READ_BUDGET_MS = 25000;

const knownReasons = new Set(['BILLING_DISABLED', 'PERMISSION_DENIED', 'SERVICE_DISABLED', 'IAM_PERMISSION_DENIED', 'UNAUTHENTICATED']);

function getToken(timeout) {
  return execFileSync('gcloud', ['auth', 'print-access-token'], {
    timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export async function verifyBilling(project, {
  token = getToken, request = fetch, sleep = delay, now = Date.now,
} = {}) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project || '')) {
    throw new Error('A valid Google project ID is required');
  }
  const deadline = now() + BILLING_READ_BUDGET_MS;
  let accessToken;
  try {
    accessToken = token(BILLING_READ_TIMEOUT_MS);
  } catch (error) {
    throw new Error(error?.code === 'ETIMEDOUT' ? 'BILLING_IDENTITY_TIMEOUT' : 'BILLING_IDENTITY_UNAVAILABLE');
  }
  if (!accessToken) throw new Error('BILLING_IDENTITY_UNAVAILABLE');

  const url = `https://cloudbilling.googleapis.com/v1/projects/${project}/billingInfo`;
  for (let attempt = 1; attempt <= BILLING_READ_ATTEMPTS; attempt++) {
    const remaining = deadline - now();
    if (remaining <= 0) break;
    const signal = AbortSignal.timeout(Math.min(BILLING_READ_TIMEOUT_MS, remaining));
    try {
      const response = await request(url, {
        method: 'GET', headers: { authorization: `Bearer ${accessToken}` }, redirect: 'error', signal,
      });
      const body = await response.json().catch(error => {
        if (signal.aborted) throw error;
        return null;
      });
      if (!response.ok) {
        const details = Array.isArray(body?.error?.details) ? body.error.details : [];
        const info = details.find(item => item?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
        const reason = [info?.reason, body?.error?.status].find(value => knownReasons.has(value));
        throw new Error(`BILLING_READ_HTTP_${response.status}${reason ? ':' + reason : ''}`);
      }
      if (!body || typeof body.billingEnabled !== 'boolean' || body.projectId !== project) {
        throw new Error('BILLING_READ_INVALID_RESPONSE');
      }
      if (!body.billingEnabled || !body.billingAccountName) throw new Error('BILLING_DISABLED_OR_UNLINKED');
      return { project, billingEnabled: true };
    } catch (error) {
      if (!signal.aborted && error?.name !== 'TimeoutError') {
        // A bare transient HTTP status (429/5xx with no definitive reason)
        // is retried inside the same bounded budget as a timeout — proven
        // live Dec 27, 2026, when a single Cloud Billing 503 killed the
        // marketing rollout at its admission step. A status carrying a
        // known reason (PERMISSION_DENIED, BILLING_DISABLED, ...) is a
        // definitive answer and never retries.
        const httpMatch = /^BILLING_READ_HTTP_(\d{3})(:[A-Z_]+)?$/.exec(error?.message || '');
        if (httpMatch) {
          const status = Number(httpMatch[1]);
          const transient = !httpMatch[2] && [429, 500, 502, 503, 504].includes(status);
          if (transient && attempt < BILLING_READ_ATTEMPTS && deadline - now() > BILLING_READ_RETRY_MS) {
            await sleep(BILLING_READ_RETRY_MS);
            continue;
          }
          throw error;
        }
        if (/^BILLING_(?:READ_INVALID_RESPONSE|DISABLED_OR_UNLINKED)$/.test(error?.message || '')) throw error;
        throw new Error('BILLING_READ_UNAVAILABLE');
      }
      if (attempt === BILLING_READ_ATTEMPTS || deadline - now() <= BILLING_READ_RETRY_MS) break;
      await sleep(BILLING_READ_RETRY_MS);
    }
  }
  throw new Error('BILLING_READ_TIMEOUT');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const billing=await verifyBilling(process.env.GOOGLE_CLOUD_PROJECT || 'elegant-racer-299721');
    const artifact=await verifyArtifactUpload();
    console.info(JSON.stringify({...billing,...artifact}));
  }
  catch (error) { console.error(JSON.stringify({error:error.message,...(error.safeDetails?{details:error.safeDetails}:{})})); process.exitCode = 1; }
}
