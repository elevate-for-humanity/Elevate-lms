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
 * The deploy workflows used to create candidates with
 * `gcloud run services update ... --no-traffic` plus a per-app flag set
 * (cpu/memory, scaling, timeout, env-var updates/removals, secret bindings,
 * probes, execution environment). Those flag sets are re-asserted on every
 * deploy, so this script accepts them verbatim (CANDIDATE_GCLOUD_FLAGS, a
 * JSON array of flag strings) and translates them into template mutations
 * on top of the service's current template. The translation is strict:
 * any flag outside the known forms fails closed, so a swapped workflow can
 * never silently drop or alter a template field. The mutation set each
 * workflow passes was diffed field-by-field against the live serving
 * template before the swap landed (see
 * ~/workspace/gate-train/app-services-cloud-run-20261229.md).
 *
 * This script changes NO traffic. Activation stays with
 * activate-tested-public-revision.mjs, which pins and verifies the exact
 * candidate before any public traffic moves.
 *
 * Env inputs:
 *   CANDIDATE_SERVICE          exact service name (elevate-<app>,
 *                              elevate-<app>, or
 *                              elevate-admin-paris-qa for rehearsal)
 *   CANDIDATE_IMAGE            <repo>@sha256:<64 hex> (immutable digest form)
 *   CANDIDATE_COMMIT           full 40-char lowercase git SHA
 *   CANDIDATE_REVISION_SUFFIX  optional revision suffix (e.g. r<sha8>-<run>-<attempt>)
 *   CANDIDATE_GCLOUD_FLAGS     optional JSON array of gcloud flag strings
 *                              (the template-affecting subset of the old
 *                              `gcloud run services update` invocation)
 *   CANDIDATE_REGION           default us-central1 (us-east1 also supported)
 *   CANDIDATE_PROJECT          default elegant-racer-299721
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const PROJECT_DEFAULT = 'elegant-racer-299721';
const SERVICE_PATTERN = /^(?:elevate-(?:admin|lms|marketing|store)|elevate-admin-paris-qa)$/;

function componentOf(service) {
  return service.replace(/^elevate-/, '').replace(/-(paris-qa)$/, '');
}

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
  let flags = [];
  if (env.CANDIDATE_GCLOUD_FLAGS) {
    try { flags = JSON.parse(env.CANDIDATE_GCLOUD_FLAGS); } catch { throw Error('CANDIDATE_GCLOUD_FLAGS must be a JSON array of flag strings'); }
    if (!Array.isArray(flags) || flags.some((flag) => typeof flag !== 'string' || !flag.startsWith('--'))) {
      throw Error('CANDIDATE_GCLOUD_FLAGS must be a JSON array of flag strings');
    }
  }
  const mutations = parseGcloudFlags(flags);
  if (mutations.suffix && suffix && mutations.suffix !== suffix) throw Error('Conflicting revision suffix inputs');
  return { service, image, commit, region, project, suffix: suffix || mutations.suffix || '', mutations, component: componentOf(service) };
}

function splitCsv(value, what) {
  if (value.startsWith('^')) throw Error(`Custom-delimiter ${what} form is unsupported`);
  return value.split(',').filter((part) => part.length > 0);
}

function parsePairs(value, what) {
  return splitCsv(value, what).map((pair) => {
    const eq = pair.indexOf('=');
    if (eq <= 0) throw Error(`Malformed ${what} entry: ${pair}`);
    return [pair.slice(0, eq), pair.slice(eq + 1)];
  });
}

function parseProbe(spec, what) {
  const probe = {};
  for (const [key, raw] of parsePairsLoose(spec, what)) {
    if (key === 'httpGet.path' || key === 'httpGet.host') {
      probe.httpGet = { ...(probe.httpGet || {}), [key.slice('httpGet.'.length)]: raw };
    } else if (key === 'httpGet.port') {
      probe.httpGet = { ...(probe.httpGet || {}), port: parseCount(raw, what) };
    } else if (['failureThreshold', 'periodSeconds', 'timeoutSeconds', 'initialDelaySeconds'].includes(key)) {
      probe[key] = parseCount(raw, what);
    } else {
      throw Error(`Unsupported ${what} key: ${key}`);
    }
  }
  if (!probe.httpGet) throw Error(`${what} must carry an httpGet probe`);
  return probe;
}

function parsePairsLoose(spec, what) {
  return spec.split(',').filter(Boolean).map((pair) => {
    const eq = pair.indexOf('=');
    if (eq <= 0) throw Error(`Malformed ${what} entry: ${pair}`);
    return [pair.slice(0, eq), pair.slice(eq + 1)];
  });
}

function parseCount(raw, what) {
  if (!/^\d+$/.test(raw)) throw Error(`Malformed ${what} count: ${raw}`);
  return Number(raw);
}

function cpuLimit(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw Error(`Malformed cpu limit: ${raw}`);
  return value >= 1 ? String(Math.trunc(value) === value ? Math.trunc(value) : value) : `${Math.round(value * 1000)}m`;
}

/**
 * Translate the template-affecting subset of a `gcloud run services update`
 * flag set into declarative template mutations. Strict: unknown flags throw.
 * `--no-traffic`/`--quiet`/`--async` are invocation behaviors, not template
 * fields; they are accepted as no-ops because this script never moves
 * traffic and always waits for the candidate revision to appear.
 */
export function parseGcloudFlags(flags = []) {
  const mutations = {
    envUpdates: [], envRemovals: [], secretUpdates: [], secretRemovals: [],
  };
  for (const flag of flags) {
    const eq = flag.indexOf('=');
    const name = eq === -1 ? flag : flag.slice(0, eq);
    const value = eq === -1 ? '' : flag.slice(eq + 1);
    switch (name) {
      case '--no-traffic': case '--quiet': case '--async': break;
      case '--cpu-boost': mutations.startupCpuBoost = true; break;
      case '--no-cpu-boost': mutations.startupCpuBoost = false; break;
      case '--cpu-throttling': mutations.cpuIdle = true; break;
      case '--no-cpu-throttling': mutations.cpuIdle = false; break;
      case '--cpu': mutations.cpu = cpuLimit(value); break;
      case '--memory':
        if (!/^\d+(?:\.\d+)?(?:Ki|Mi|Gi|Ti|k|M|G)?$/.test(value)) throw Error(`Malformed memory limit: ${value}`);
        mutations.memory = value; break;
      case '--min': case '--min-instances': mutations.minInstanceCount = parseCount(value, name); break;
      case '--max': case '--max-instances': mutations.maxInstanceCount = parseCount(value, name); break;
      case '--timeout': mutations.timeoutSeconds = parseCount(value.replace(/s$/, ''), name); break;
      case '--execution-environment':
        if (value !== 'gen1' && value !== 'gen2') throw Error(`Unsupported execution environment: ${value}`);
        mutations.executionEnvironment = value === 'gen2' ? 'EXECUTION_ENVIRONMENT_GEN2' : 'EXECUTION_ENVIRONMENT_GEN1';
        break;
      case '--update-env-vars':
        for (const [key, val] of parsePairs(value, '--update-env-vars')) mutations.envUpdates.push({ name: key, value: val });
        break;
      case '--remove-env-vars':
        for (const key of splitCsv(value, '--remove-env-vars')) mutations.envRemovals.push(key);
        break;
      case '--update-secrets':
        for (const entry of splitCsv(value, '--update-secrets')) {
          const entryEq = entry.indexOf('=');
          if (entryEq <= 0) throw Error(`Unsupported --update-secrets entry (env-var form required): ${entry}`);
          const envName = entry.slice(0, entryEq);
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) throw Error(`Unsupported --update-secrets entry (env-var form required): ${entry}`);
          const rest = entry.slice(entryEq + 1);
          const colon = rest.lastIndexOf(':');
          const secret = colon === -1 ? rest : rest.slice(0, colon);
          const version = colon === -1 ? 'latest' : rest.slice(colon + 1);
          if (!secret || !/^(?:\d+|latest)$/.test(version)) throw Error(`Malformed --update-secrets entry: ${entry}`);
          mutations.secretUpdates.push({ name: envName, secret, version });
        }
        break;
      case '--remove-secrets':
        for (const key of splitCsv(value, '--remove-secrets')) mutations.secretRemovals.push(key);
        break;
      case '--startup-probe': mutations.startupProbe = parseProbe(value, '--startup-probe'); break;
      case '--liveness-probe': mutations.livenessProbe = parseProbe(value, '--liveness-probe'); break;
      case '--revision-suffix':
        if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(value)) throw Error('Invalid revision suffix');
        mutations.suffix = value; break;
      default: throw Error(`Unsupported gcloud flag for candidate stamping: ${name}`);
    }
  }
  return mutations;
}

function applyEnvMutations(container, mutations) {
  let env = Array.isArray(container.env) ? [...container.env] : [];
  for (const name of mutations.envRemovals) env = env.filter((entry) => entry.name !== name);
  for (const name of mutations.secretRemovals) {
    const existing = env.find((entry) => entry.name === name);
    if (!existing) throw Error(`--remove-secrets target is not set: ${name}`);
    if (!existing.valueSource?.secretKeyRef) throw Error(`--remove-secrets target is not secret-backed: ${name}`);
    env = env.filter((entry) => entry.name !== name);
  }
  for (const update of mutations.envUpdates) {
    const entry = { name: update.name, value: update.value };
    const index = env.findIndex((candidate) => candidate.name === update.name);
    if (index === -1) env.push(entry); else env[index] = entry;
  }
  for (const update of mutations.secretUpdates) {
    const entry = { name: update.name, valueSource: { secretKeyRef: { secret: update.secret, version: update.version } } };
    const index = env.findIndex((candidate) => candidate.name === update.name);
    if (index === -1) env.push(entry); else env[index] = entry;
  }
  container.env = env;
}

/** Apply declarative mutations (from parseGcloudFlags) to a template clone. */
export function applyMutations(template, mutations = {}) {
  const next = template;
  if (!Array.isArray(next.containers) || !next.containers[0]) throw Error('Service template has no container');
  const container = next.containers[0];
  if (mutations.cpu !== undefined || mutations.memory !== undefined || mutations.cpuIdle !== undefined || mutations.startupCpuBoost !== undefined) {
    container.resources = { ...(container.resources || {}) };
    if (mutations.cpu !== undefined || mutations.memory !== undefined) {
      container.resources.limits = { ...(container.resources.limits || {}) };
      if (mutations.cpu !== undefined) container.resources.limits.cpu = mutations.cpu;
      if (mutations.memory !== undefined) container.resources.limits.memory = mutations.memory;
    }
    if (mutations.cpuIdle !== undefined) container.resources.cpuIdle = mutations.cpuIdle;
    if (mutations.startupCpuBoost !== undefined) container.resources.startupCpuBoost = mutations.startupCpuBoost;
  }
  if (mutations.minInstanceCount !== undefined || mutations.maxInstanceCount !== undefined) {
    next.scaling = { ...(next.scaling || {}) };
    if (mutations.minInstanceCount !== undefined) next.scaling.minInstanceCount = mutations.minInstanceCount;
    if (mutations.maxInstanceCount !== undefined) next.scaling.maxInstanceCount = mutations.maxInstanceCount;
  }
  if (mutations.timeoutSeconds !== undefined) next.timeout = `${mutations.timeoutSeconds}s`;
  if (mutations.executionEnvironment !== undefined) next.executionEnvironment = mutations.executionEnvironment;
  if (mutations.startupProbe !== undefined) container.startupProbe = mutations.startupProbe;
  if (mutations.livenessProbe !== undefined) container.livenessProbe = mutations.livenessProbe;
  if ((mutations.envUpdates || []).length || (mutations.envRemovals || []).length ||
      (mutations.secretUpdates || []).length || (mutations.secretRemovals || []).length) {
    applyEnvMutations(container, {
      envUpdates: mutations.envUpdates || [], envRemovals: mutations.envRemovals || [],
      secretUpdates: mutations.secretUpdates || [], secretRemovals: mutations.secretRemovals || [],
    });
  }
  return next;
}

/** Pure template mutation: image + identity labels (+ optional revision name, + flag mutations). */
export function stampTemplate(template, { service, image, commit, component, suffix, mutations }) {
  const next = structuredClone(template);
  if (!Array.isArray(next.containers) || !next.containers[0]) throw Error('Service template has no container');
  next.containers[0] = { ...next.containers[0], image };
  next.labels = { ...(next.labels || {}), commit, component };
  if (suffix) next.revision = `${service}-${suffix}`;
  if (mutations) applyMutations(next, mutations);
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
  const patchResponse = await call('PATCH', `${base}?updateMask=template`, { template });
  // The v2 PATCH returns a long-running operation. A rejected operation
  // (the template update accepted, then refused while creating the
  // revision) previously surfaced only as a revision that never appeared;
  // wait for the operation and name its error instead. Responses without
  // an operation keep the original behavior.
  if (patchResponse?.name && patchResponse.done !== true) {
    let operation = patchResponse;
    for (let attempt = 0; attempt < attempts && operation && operation.done !== true; attempt++) {
      await pause(4000);
      operation = await call('GET', `https://run.googleapis.com/v2/${operation.name}`);
    }
    if (operation?.error) {
      throw Error(`Candidate template update operation failed: ${operation.error.status || operation.error.code || 'unknown'}: ${operation.error.message || 'no message'}`);
    }
  }
  let created = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const after = await call('GET', base);
    const name = revisionResourceName(after.latestCreatedRevision);
    if (name && name !== beforeRevision) { created = name; break; }
    if (attempt + 1 < attempts) await pause(4000);
  }
  if (!created) {
    // Idempotent re-drive: an earlier attempt may already have stamped
    // this exact template, in which case the PATCH is a no-op and no new
    // revision ever appears — the latest created revision IS the
    // candidate. Accept it only when its image digest and identity
    // labels match the stamp exactly (the same validation applied to a
    // fresh candidate below); anything else still fails closed, now
    // naming the revision that was actually observed.
    const current = await call('GET', base);
    const latest = revisionResourceName(current.latestCreatedRevision);
    if (latest) {
      const existing = await call('GET', `${base}/revisions/${latest}`);
      const digest = String(input.image).split('@')[1];
      if ((existing?.containers?.[0]?.image || '').endsWith('@' + digest) &&
          existing?.labels?.commit === input.commit &&
          existing?.labels?.component === input.component) {
        created = latest;
      }
    }
    if (!created) {
      throw Error(`Candidate revision did not appear after template update (latestCreatedRevision=${latest || 'none'}, expected a new revision for commit ${input.commit})`);
    }
  }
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
