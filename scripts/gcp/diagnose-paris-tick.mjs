// Bounded diagnostic for the platform-identity PARIS tick (Dec 26,
// 2026): the cron-scheduler's tick POST to /api/cron/paris-code-repair
// failed (curl -sf, body hidden) after the in-process conversion
// deployed. The route's catch writes exactly one trace line —
// '[PARIS] repair phase failed <errorCode> <diagnostic> <cause>' —
// whose diagnostic is redacted by describeParisPhaseFailure by
// design. This reader prints ONLY that line (capped) plus the
// request-log status/latency for the route, so the failure names
// itself without exposing payloads, prompts, or credentials.
import { google, PROJECT } from './runtime-config.mjs';

const phaseFilter = 'resource.type="cloud_run_revision" AND resource.labels.service_name="elevate-admin-migration" AND textPayload:"[PARIS] repair phase failed"';
const phaseEntries = JSON.parse(google(['logging', 'read', phaseFilter, '--project', PROJECT, '--freshness=8h', '--limit=20', '--format=json']));
const phaseFailures = (Array.isArray(phaseEntries) ? phaseEntries : []).map((entry) => ({
  timestamp: entry.timestamp,
  revision: entry.resource?.labels?.revision_name,
  line: String(entry.textPayload || '').slice(0, 400),
}));

const requestFilter = 'resource.type="cloud_run_revision" AND resource.labels.service_name="elevate-admin-migration" AND httpRequest.requestUrl:"/api/cron/paris-code-repair"';
const requestEntries = JSON.parse(google(['logging', 'read', requestFilter, '--project', PROJECT, '--freshness=8h', '--limit=20', '--format=json']));
const requests = (Array.isArray(requestEntries) ? requestEntries : []).map((entry) => ({
  timestamp: entry.timestamp,
  status: entry.httpRequest?.status,
  latency: entry.httpRequest?.latency,
  revision: entry.resource?.labels?.revision_name,
}));

console.log(JSON.stringify({ phaseFailures, requests }, null, 2));
