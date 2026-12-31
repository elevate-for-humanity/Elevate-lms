'use client';

import { useCallback, useEffect, useState } from 'react';

type RemediationException = {
  id: string;
  subject_type: string | null;
  subject_id: string | null;
  detected_condition: string | null;
  proposed_action: string | null;
  execution_status: string | null;
  attempt_count: number | null;
  max_attempts: number | null;
  escalation_status: string | null;
  failure_reason: string | null;
  updated_at: string | null;
};

/**
 * Missing-document remediation exceptions. The batch reconcile runs
 * unattended, but escalated cases were visible nowhere: this panel reads
 * the built /api/admin/automation/application-remediation queue and lets an
 * admin re-run remediation for one application on demand.
 */
export default function RemediationExceptionsPanel() {
  const [rows, setRows] = useState<RemediationException[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/automation/application-remediation', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setRows(body.exceptions ?? []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load remediation exceptions');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function remediate(row: RemediationException) {
    if (!row.subject_id) return;
    setBusyId(row.id);
    setNotice('');
    try {
      const res = await fetch('/api/admin/automation/application-remediation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId: row.subject_id, triggerType: 'admin_reconciliation' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setNotice('Remediation run completed for this application.');
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Remediation failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-label="Missing-document remediation exceptions" className="mb-8 rounded-xl bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-slate-900">Missing-document remediation exceptions</h2>
      <p className="mt-1 text-sm text-slate-600">
        Applications whose missing-document follow-up escalated. The batch reconcile works these
        unattended; run remediation for a single application here when one needs attention now.
      </p>
      {notice && <p className="mt-3 text-sm font-medium text-slate-800">{notice}</p>}
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {rows === null && !error && <p className="mt-3 text-sm text-slate-500">Loading exceptions…</p>}
      {rows !== null && rows.length === 0 && (
        <p className="mt-3 text-sm text-slate-600">No escalated remediation exceptions right now.</p>
      )}
      {rows !== null && rows.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">{row.detected_condition || 'Missing documents'}</p>
                <p className="text-sm text-slate-600">
                  Application {row.subject_id || '—'} · {row.execution_status || 'pending'} · attempts{' '}
                  {row.attempt_count ?? 0}/{row.max_attempts ?? '—'} · escalated: {row.escalation_status || '—'}
                </p>
                {row.proposed_action && <p className="text-sm text-slate-600">Proposed: {row.proposed_action}</p>}
                {row.failure_reason && <p className="text-sm text-red-700">Last failure: {row.failure_reason}</p>}
              </div>
              <button
                type="button"
                disabled={!row.subject_id || busyId === row.id}
                onClick={() => remediate(row)}
                className="inline-flex min-h-11 items-center rounded-xl bg-blue-800 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-900 disabled:opacity-60"
              >
                {busyId === row.id ? 'Running…' : 'Run remediation'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
