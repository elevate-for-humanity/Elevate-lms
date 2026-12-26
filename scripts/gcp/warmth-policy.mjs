import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// Warmth policy as code (owner regime: no warm/idle billing; scale-to-zero).
// Every Cloud Run service in the project carries an explicit min-instances
// decision. Default is 0. A service may be warm ONLY if it is named here
// with its reason. Two kinds of exception:
//   allowed  — an owner order sanctions the warmth; the tripwire stays silent.
//   pending  — a user-facing service whose cold start is unproven; the
//              tripwire REPORTS it (never enforces) until the owner decides.
// Anything else found warm is a violation: reported by the tripwire and, for
// the cold-safe set, enforced back to 0 by --enforce.
export const PROJECT = 'elegant-racer-299721';
export const REGIONS = ['us-central1', 'us-east1'];

export const WARM_ALLOWLIST = [
  {
    service: 'elevate-owned-cpu-llm',
    region: 'us-east1',
    maxMin: 1,
    kind: 'allowed',
    reason: 'Owner order 2026-12-25: the owned-model fleet stays warm (one instance) so the endpoint answers within deadline; reduce-model-idle.mjs retired by the same order.',
  },
  {
    service: 'elevate-studio-browser',
    region: 'us-central1',
    maxMin: 1,
    kind: 'pending',
    reason: 'Production browser backend since the 2026-12-25 step-8 migration. Cold start UNPROVEN for this service; setting the serving revision to 0 is the owner decision D5. Measurement that settles it: p95 time-to-first-byte of a cold revision after 15 min idle.',
  },
];

// Services whose warmth may be auto-enforced to 0 (request-driven, cold-safe,
// proven at 0 in the 2026-12-24 certification audit or owned by
// reduce-idle-capacity.mjs). User-facing production services are NEVER in
// this set: their warmth is reported, not enforced.
export const ENFORCEABLE = new Set([
  'elevate-admin-paris-qa',
  'elevate-lms-migration',
  'elevate-store-migration',
  'elevate-admin-migration',
  'runner-waker',
]);

export function minimumsOf(serviceState) {
  return {
    service: serviceState?.metadata?.annotations?.['run.googleapis.com/minScale'] || '0',
    template: serviceState?.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] || '0',
  };
}

// revisions: [{name, minScale, tags:[], serving:bool}]
export function evaluateWarmth(services) {
  const violations = [], exceptions = [], ok = [];
  for (const svc of services) {
    const allow = WARM_ALLOWLIST.find(a => a.service === svc.name && a.region === svc.region);
    const budget = allow ? allow.maxMin : 0;
    const warm = [], over = [];
    const note = (label, val) => {
      if (Number(val ?? 0) > 0) warm.push(`${label} minScale ${val}`);
      if (Number(val ?? 0) > budget) over.push(`${label} minScale ${val} > allowed ${budget}`);
    };
    note('service-level', svc.serviceMin);
    note('template', svc.templateMin);
    // Only revisions that can receive traffic (serving a percentage or
    // carrying a tag) hold warm instances; an unrouted revision bills
    // nothing whatever its template says, so it is not counted.
    let warmRouted = 0;
    for (const rev of svc.revisions || []) {
      if (!rev.serving && !(rev.tags && rev.tags.length)) continue;
      const label = `revision ${rev.name}` + (rev.tags?.length ? ` (tags: ${rev.tags.join(',')})` : '') + (rev.serving ? ' (SERVING)' : '');
      note(label, rev.minScale);
      if (Number(rev.minScale ?? 0) > 0) warmRouted++;
    }
    if (warmRouted > budget) over.push(`${warmRouted} routed revisions hold warm instances > allowed ${budget}`);
    if (!warm.length) { ok.push(svc.name + '@' + svc.region); continue; }
    if (allow && !over.length) {
      // Warm, but inside a recorded decision: an exception, not a violation.
      exceptions.push({service: svc.name, region: svc.region, kind: allow.kind, reason: allow.reason, findings: warm});
    } else {
      violations.push({service: svc.name, region: svc.region, findings: over.length ? over : warm, enforceable: ENFORCEABLE.has(svc.name)});
    }
  }
  return {violations, exceptions, ok};
}

const cli = args => execFileSync('gcloud', args, {encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024}).trim();
const json = args => JSON.parse(cli([...args, '--format=json']));

export function readLiveState() {
  const services = [];
  for (const region of REGIONS) {
    let list = [];
    try { list = json(['run', 'services', 'list', `--project=${PROJECT}`, `--region=${region}`]); } catch { list = []; }
    for (const s of list) {
      const name = s.metadata.name;
      const mins = minimumsOf(s);
      let revisions = [];
      try {
        const revs = json(['run', 'revisions', 'list', `--service=${name}`, `--project=${PROJECT}`, `--region=${region}`]);
        const trafficByRev = new Map();
        for (const t of s.status?.traffic || []) if (t.revisionName) trafficByRev.set(t.revisionName, t);
        revisions = revs.map(r => ({
          name: r.metadata.name,
          minScale: r.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? r.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0',
          tags: [...new Set((s.status?.traffic || []).filter(t => t.revisionName === r.metadata.name && t.tag).map(t => t.tag))],
          serving: (trafficByRev.get(r.metadata.name)?.percent || 0) > 0,
        }));
      } catch { revisions = []; }
      services.push({name, region, serviceMin: mins.service, templateMin: mins.template, revisions});
    }
  }
  return services;
}

export function enforce(services, verdict) {
  const actions = [];
  for (const v of verdict.violations) {
    if (!v.enforceable) { actions.push({service: v.service, action: 'report-only (not in cold-safe enforceable set)'}); continue; }
    cli(['run', 'services', 'update', v.service, `--project=${PROJECT}`, `--region=${v.region}`, '--min-instances=0', '--quiet']);
    actions.push({service: v.service, action: 'min-instances set to 0 (service update)'});
  }
  return actions;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv.includes('--enforce') ? 'enforce' : 'report';
  const services = readLiveState();
  const verdict = evaluateWarmth(services);
  let actions = [];
  if (mode === 'enforce') actions = enforce(services, verdict);
  const out = {mode, servicesInspected: services.length, violations: verdict.violations, exceptions: verdict.exceptions, ok: verdict.ok, actions};
  console.log(JSON.stringify(out, null, 1));
  for (const v of verdict.violations) console.log(`::error title=Warmth policy violation::${v.service}@${v.region}: ${v.findings.join('; ')}`);
  for (const e of verdict.exceptions) console.log(`::notice title=Warmth exception (${e.kind})::${e.service}@${e.region}: ${e.reason}`);
  if (verdict.violations.length) process.exit(1);
}
