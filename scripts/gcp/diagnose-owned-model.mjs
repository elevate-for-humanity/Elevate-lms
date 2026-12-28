// Bounded diagnostic for the owned CPU model service (Dec 26, 2026):
// the Studio banner reads "Paris private inference is unavailable"
// (probeOwnedModel verified=false). This reader prints ONLY the
// service's structural state — status conditions, traffic, scaling
// annotations, latest revisions with their conditions — plus recent
// warning/error log lines from the service, so the cause names itself
// without exposing prompts, payloads, or credentials.
import { google, PROJECT } from './runtime-config.mjs';

const SERVICE = 'elevate-owned-cpu-llm';
const REGION = 'us-east1';

const describe = JSON.parse(google(['run', 'services', 'describe', SERVICE, '--project', PROJECT, '--region', REGION, '--format=json']));
const conditions = (describe.status?.conditions ?? []).map((c) => ({ type: c.type, status: c.status, reason: c.reason ?? null, message: c.message ? String(c.message).slice(0, 200) : null }));
const traffic = (describe.status?.traffic ?? []).map((t) => ({ revisionName: t.revisionName ?? null, percent: t.percent ?? null, tag: t.tag ?? null }));
const annotations = describe.spec?.template?.metadata?.annotations ?? {};
const scaling = {
  minInstances: annotations['autoscaling.knative.dev/minScale'] ?? null,
  maxInstances: annotations['autoscaling.knative.dev/maxScale'] ?? null,
};
const container = describe.spec?.template?.spec?.containers?.[0] ?? {};
const resources = container.resources?.limits ?? {};
const serviceState = {
  url: describe.status?.url ?? null,
  latestReadyRevision: describe.status?.latestReadyRevisionName ?? null,
  latestCreatedRevision: describe.status?.latestCreatedRevisionName ?? null,
  conditions, traffic, scaling,
  resources: { cpu: resources.cpu ?? null, memory: resources.memory ?? null },
};

const revisionsRaw = JSON.parse(google(['run', 'revisions', 'list', '--service', SERVICE, '--project', PROJECT, '--region', REGION, '--format=json', '--limit=5']));
const revisions = (Array.isArray(revisionsRaw) ? revisionsRaw : []).map((r) => ({
  name: r.metadata?.name ?? null,
  created: r.metadata?.creationTimestamp ?? null,
  conditions: (r.status?.conditions ?? []).map((c) => ({ type: c.type, status: c.status, reason: c.reason ?? null })),
  logUrl: undefined,
}));

const logFilter = `resource.type="cloud_run_revision" AND resource.labels.service_name="${SERVICE}" AND severity>=WARNING`;
const logEntries = JSON.parse(google(['logging', 'read', logFilter, '--project', PROJECT, '--freshness=6h', '--limit=25', '--format=json']));
const logs = (Array.isArray(logEntries) ? logEntries : []).map((e) => ({
  timestamp: e.timestamp,
  severity: e.severity,
  revision: e.resource?.labels?.revision_name ?? null,
  line: String(e.textPayload || e.jsonPayload?.message || '').slice(0, 300),
}));

const latestRevision = JSON.parse(google(['run', 'revisions', 'describe', serviceState.latestReadyRevision, '--project', PROJECT, '--region', REGION, '--format=json']));
const latestRevisionState = {
  name: serviceState.latestReadyRevision,
  conditions: (latestRevision.status?.conditions ?? []).map((c) => ({ type: c.type, status: c.status, reason: c.reason ?? null, message: c.message ? String(c.message).slice(0, 200) : null })),
};
const iam = JSON.parse(google(['run', 'services', 'get-iam-policy', SERVICE, '--project', PROJECT, '--region', REGION, '--format=json']));
const invokers = (iam.bindings ?? []).filter((b) => b.role === 'roles/run.invoker').flatMap((b) => b.members ?? []);
console.log(JSON.stringify({ serviceState, latestRevisionState, invokers, revisions, logs }, null, 2));
