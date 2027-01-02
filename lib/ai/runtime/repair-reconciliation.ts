import 'server-only';
import {applyGuardedParisRepairWrite} from './paris-guarded-write.mjs';

/** Historical failures remain evidence. Retirement prevents replay and never
 * substitutes for independent code, deployment or runtime verification. */
export function recoveredIncident(repair: any, events: any[]) {
  if (repair.source_job_id || !['queued', 'blocked'].includes(repair.status)) return null;
  const match = String(repair.fingerprint ?? '').match(/^(.+):(quality|unknown):(?:[a-f0-9]{40}|incident:.+)$/);
  if (!match || !String(repair.goal ?? '').startsWith(`Diagnose and repair the recurring ${match[2]} failure in ${match[1]}.`)) return null;
  // A successful call with no correlation is only a service observation.
  // It cannot certify unrelated GitHub, model-timeout or code-repair incidents.
  // Legacy "unavailable" correlations retain their history until a distinct
  // failure-specific recovery can be demonstrated.
  const correlation = String(repair.goal ?? '').match(/Correlation:\s*([^\n.]+)\.?/i)?.[1]?.trim();
  if (!correlation || correlation === 'unavailable') return null;
  const lastAttempt = Date.parse(repair.updated_at ?? repair.created_at);
  if (!Number.isFinite(lastAttempt)) return null;
  const related = events.filter(event => event.operation === match[1] &&
    event.correlation_id === correlation && Number.isFinite(Date.parse(event.created_at)));
  const recovery = related.filter(event => event.status === 'completed' &&
    Date.parse(event.created_at) > lastAttempt)
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0];
  if (!recovery) return null;
  // A subsequent failure cancels recovery evidence; do not retire on the
  // strength of a transient success during an ongoing failed incident.
  if (related.some(event => event.status === 'failed' &&
    Date.parse(event.created_at) > Date.parse(recovery.created_at))) return null;
  return { disposition: 'historical_incident_recovered', replay: false, operation: match[1],
    correlationId: correlation, recoveryEventId: recovery.id,
    recoveredAt: recovery.created_at, verifiedRepair: false };
}

/** A completed originating job is only a source-stage observation.
 * It never certifies publication, live traffic, or autonomous repair acceptance;
 * it must not suppress work still needed on a running course build. */
export function completedSourceIncident(repair: any, source: any) {
  if (!repair.source_job_id || !['queued', 'blocked'].includes(repair.status) ||
    repair.attempt_count !== 0 || repair.workflow_run_id != null || repair.candidate != null ||
    !['SOURCE_DEFECT_RESOLVED', 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED',
      'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING'].includes(repair.error_code)) return null;
  if (source?.id !== repair.source_job_id || source.status !== 'completed') return null;
  return {disposition:'source_stage_completed_publication_unverified',
    sourceJobId:source.id,sourceStatus:source.status,verifiedRepair:false,liveVerified:false};
}

export async function reconcileRecoveredRepairs(db: any, events: any[]) {
  const rows: any[] = [];
  for (let page = 0; ; page++) {
    if (page >= 10) throw Error('PARIS_REPAIR_RECONCILIATION_SCAN_LIMIT');
    const result = await db.from('paris_code_repairs').select('id,ledger_revision,status,goal,fingerprint,source_job_id,updated_at,created_at,error_code,verification,attempt_count,workflow_run_id,candidate')
      .in('status', ['queued', 'blocked']).order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(page * 200, page * 200 + 199);
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw Error('PARIS_REPAIR_RECONCILIATION_EVIDENCE_REQUIRED');
    rows.push(...result.data);
    if (result.data.length < 200) break;
  }
  // Read the exact source job once per ID. A status label from the repair
  // itself is never authoritative evidence of source completion.
  const eligible = rows.filter(repair => repair.source_job_id &&
    repair.attempt_count === 0 && repair.workflow_run_id == null && repair.candidate == null &&
    ['SOURCE_DEFECT_RESOLVED', 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED',
      'SOURCE_WORKER_COMPLETED_ACCEPTANCE_PENDING'].includes(repair.error_code) &&
    repair.verification?.sourceCompletion?.sourceJobId !== repair.source_job_id);
  const ids = [...new Set(eligible.map(repair => repair.source_job_id))];
  const sources = new Map<string, any>();
  if (ids.length) {
    const result = await db.from('ultimate_build_jobs').select('id,status').in('id', ids);
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw Error('PARIS_SOURCE_RECONCILIATION_EVIDENCE_REQUIRED');
    for (const source of result.data) sources.set(source.id, source);
  }
  let retired = 0;
  for (const repair of rows) {
    const sourceEvidence = completedSourceIncident(repair, sources.get(repair.source_job_id));
    if (sourceEvidence && repair.verification?.sourceCompletion?.sourceJobId !== repair.source_job_id) {
      // Evidence only: do not touch status, error, attempts, candidate, history,
      // or release SHA. Other workers can still complete/publish this course.
      // Self-healing guarded write (Dec 30, 2026): a row the system's
      // own advancement moved since the scan is re-read and the note
      // re-based onto its fresh verification, instead of the raised
      // stale error aborting the tick at its head. A refused heal
      // keeps the historical outcomes: the empty-CAS case throws
      // PARIS_SOURCE_COMPLETION_LOST_CAS, a raised refusal throws
      // the guard's own error.
      await applyGuardedParisRepairWrite(db, {
        id: repair.id, kind: 'monitor', snapshot: repair,
        build: (fresh: any) => {
          if (fresh.attempt_count !== 0) return null;
          return { toStatus: fresh.status, values: {
            verification: {...(fresh.verification ?? {}), sourceCompletion: sourceEvidence},
          }, extraEq: [['attempt_count', 0], ['updated_at', fresh.updated_at]] };
        },
        emptyCasCode: 'PARIS_SOURCE_COMPLETION_LOST_CAS', selectColumns: 'id',
      });
      continue;
    }
    const evidence = recoveredIncident(repair, events);
    if (!evidence || repair.verification?.reconciliation?.replay === false) continue;
    // Self-healing guarded write (Dec 30, 2026), same discipline as
    // the source-completion note above. The empty-CAS outcome stays
    // what it was — the row is simply not retired this pass and the
    // next pass re-reads it fresh; a raised refusal still throws.
    try {
      await applyGuardedParisRepairWrite(db, {
        id: repair.id, kind: 'monitor', snapshot: repair,
        build: (fresh: any) => {
          if (fresh.status !== repair.status) return null;
          // The recovery evidence is a function of the row (its
          // last-attempt time); recompute it against the fresh row
          // rather than re-presenting the snapshot's evidence.
          const freshEvidence = recoveredIncident(fresh, events);
          if (!freshEvidence) return null;
          return { toStatus: 'blocked', values: {
            status: 'blocked',
            ...(fresh.status === 'queued' ? {error_code: 'SOURCE_INCIDENT_RECOVERED'} : {}),
            verification: {...(fresh.verification ?? {}), reconciliation: freshEvidence},
          }, extraEq: [['updated_at', fresh.updated_at]] };
        },
        emptyCasCode: 'PARIS_RECONCILIATION_LOST_CAS', selectColumns: 'id',
      });
      retired++;
    } catch (error: any) {
      if (!(error?.parisHealRefused && error.message === 'PARIS_RECONCILIATION_LOST_CAS')) throw error;
    }
  }
  return { scanned: rows.length, retired };
}
