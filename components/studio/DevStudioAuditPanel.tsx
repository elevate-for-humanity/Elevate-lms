'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, ScrollText } from 'lucide-react';

type AuditLog = {
  id: string;
  actor_id: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  trace_id: string | null;
  created_at: string;
};

export default function DevStudioAuditPanel() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [action, setAction] = useState('');
  const [resourceType, setResourceType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (action.trim()) params.set('action', action.trim());
      if (resourceType.trim()) params.set('resourceType', resourceType.trim());
      const res = await fetch(`/api/admin/dev-studio/audit?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503 && (data as { error?: string }).error) {
        setNotReady(true);
        setLogs([]);
        return;
      }
      if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
      setNotReady(false);
      setLogs(Array.isArray((data as { logs?: AuditLog[] }).logs) ? (data as { logs: AuditLog[] }).logs : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [action, resourceType]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="mt-6 rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <ScrollText className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Dev Studio audit log</h2>
          <span className="text-xs text-slate-500">Every recorded studio action (dev_audit_logs)</span>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2 px-4 py-3">
        <input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Filter by action (contains)…"
          className="w-56 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-slate-500 focus:outline-none"
        />
        <input
          value={resourceType}
          onChange={(e) => setResourceType(e.target.value)}
          placeholder="Resource type…"
          className="w-44 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-slate-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
        >
          Apply filters
        </button>
      </div>

      {error && (
        <div className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}
      {notReady && (
        <p className="px-4 pb-4 text-xs text-slate-500">
          The audit log table is not ready yet — it appears here as soon as the studio starts recording actions.
        </p>
      )}
      {!notReady && loading && !logs.length && (
        <div className="flex items-center gap-2 px-4 pb-4 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading audit entries…
        </div>
      )}
      {!notReady && !loading && !logs.length && !error && (
        <p className="px-4 pb-4 text-xs text-slate-500">No audit entries match these filters.</p>
      )}
      {logs.length > 0 && (
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-slate-600">When</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Action</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Resource</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Actor</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Trace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-600">
                    {new Date(log.created_at).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-900">{log.action}</td>
                  <td className="px-4 py-2 text-slate-700">
                    {log.resource_type ?? '—'}
                    {log.resource_id ? <span className="text-slate-400"> · {log.resource_id.slice(0, 8)}…</span> : null}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{log.actor_id ? `${log.actor_id.slice(0, 8)}…` : 'system'}</td>
                  <td className="px-4 py-2 font-mono text-slate-500">{log.trace_id ? log.trace_id.slice(0, 8) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
