/**
 * Create a zero-traffic candidate revision whose template carries its build
 * identity as revision metadata: labels.commit = <full git SHA> and
 * labels.component = <app>, stamped in the SAME control-plane update that
 * sets the immutable image digest.
 *
 * Why this exists (owner ruling, Dec 29, 2026): "what is Admin serving" must
 * be answerable from the Google Cloud control plane (services describe ->
 * revisions describe), never from an app's /api/version endpoint. Revision
 * labels can only be set at creation time, through the revision template —
 * gcloud's `run services update` exposes no template-label flag — so the
 * candidate creation is done as one Cloud Run v2 PATCH (updateMask=template)
 * carrying image + labels atomically. A labels-only pre-stamp would create a
 * stray revision wearing the new commit label on the old image; a post-hoc
 * stamp is impossible (revision labels are immutable after creation). One
 * PATCH, one revision, correct image, correct label.
 *
 * This script changes NO traffic. Activation stays with
 * activate-tested-public-revision.mjs, which pins and verifies the exact
 * candidate before any public traffic moves.
 *
 * Env inputs:
 *   CANDIDATE_SERVICE          exact service name (elevate-<app>-migration,
 *                              or elevate-admin-paris-qa for rehearsal)
 *   CANDIDATE_IMAGE            <repo>@sha256:<64 hex> (immutable digest form)
 *   CANDIDATE_COMMIT           full 40-char lowercase git SHA
 *   CANDIDATE_REVISION_SUFFIX  optional revision suffix (e.g. r<sha8>-<run>-<attempt>)
 *   CANDIDATE_REGION           default us-central1 (us-east1 also supported)
 *   CANDIDATE_PROJECT          default elegant-racer-299721
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const PROJECT_DEFAULT = 'elegant-racer-299721';
const SERVICE_PATTERN = /^elevate-(admin|lms|marketing|store)(-migration|-paris-qa)$/;

export function parseInputs(env = process.env) {
  const service = env.CANDIDATE_SERVICE || '';
  const image = env.CANDIDATE_IMAGE || '';
  const commit = env.CANDIDATE_COMMIT || '';
  const region = env.CANDIDATE_REGION || 'us-central1';
  const project = env.CANDIDATE_PROJECT || PROJECT_DEFAULT;
  const suffix = env.CANDIDATE_REVISION_SUFFIX || '';
  if (!SERVICE_PATTERN.test(service)) throw Error('Exact managed Cloud Run service required');
  if (!/^[a-z0-9.-]+\.pkg\.dev\/[^\s@]+@sha256:[a-f0-9]{64}$/.test(image)) {
    throw Error('Candidate image must be an immutable Artifact Registry digest');
  }
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('Candidate commit must be a full immutable SHA');
  if (!['us-central1', 'us-east1'].includes(region)) throw Error('Unsupported public runtime region');
  if (suffix && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(suffix)) throw Error('Invalid revision suffix');
  const component = service.replace(/^elevate-/, '').replace(/-(migration|paris-qa)$/, '');
  return { service, image, commit, region, project, suffix, component };
}

/** Pure template mutation: image + identity labels (+ optional revision name). */
export function stampTemplate(template, { service, image, commit, component, suffix }) {
  const next = structuredClone(template);
  if (!Array.isArray(next.containers) || !next.containers[0]) throw Error('Service template has no container');
  next.containers[0] = { ...next.containers[0], image };
  next.labels = { ...(next.labels || {}), commit, component };
  if (suffix) next.revision = `${service}-${suffix}`;
  return next;
}

export function revisionResourceName(revision) {
  return String(revision || '').split('/').pop();
}

export async function updateCandidateImage({
  env = process.env,
  fetcher = fetch,
  token = () => execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim(),
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  attempts = 45,
  report = (entry) => console.log(JSON.stringify(entry)),
} = {}) {
  const input = parseInputs(env);
  const accessToken = token();
  const base = `https://run.googleapis.com/v2/projects/${input.project}/locations/${input.region}/services/${input.service}`;
  const call = async (method, url, body) => {
    const response = await fetcher(url, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error(`Cloud Run API ${method} failed with HTTP ${response.status}`);
    return response.json();
  };
  const before = await call('GET', base);
  const beforeRevision = revisionResourceName(before.latestCreatedRevision);
  if (!beforeRevision) throw Error('Service has no created revision to compare against');
  const template = stampTemplate(before.template || {}, input);
  await call('PATCH', `${base}?updateMask=template`, { template });
  let created = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const after = await call('GET', base);
    const name = revisionResourceName(after.latestCreatedRevision);
    if (name && name !== beforeRevision) { created = name; break; }
    if (attempt + 1 < attempts) await pause(4000);
  }
  if (!created) throw Error('Candidate revision did not appear after template update');
  const revision = await call('GET', `${base}/revisions/${created}`);
  const digest = String(input.image).split('@')[1];
  const servedImage = revision?.containers?.[0]?.image || '';
  if (!servedImage.endsWith('@' + digest)) throw Error('Candidate revision image digest does not match the stamped image');
  if (revision?.labels?.commit !== input.commit) throw Error('Candidate revision commit label does not match the stamped commit');
  if (revision?.labels?.component !== input.component) throw Error('Candidate revision component label does not match');
  const result = { service: input.service, revision: created, commit: input.commit, component: input.component, image: servedImage, trafficChanged: false };
  report({ event: 'candidate_stamped', ...result });
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await updateCandidateImage();
}
