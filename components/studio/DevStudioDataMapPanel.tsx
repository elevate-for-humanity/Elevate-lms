'use client';

import { useCallback, useEffect, useState } from 'react';
import { Database, Loader2, RefreshCw } from 'lucide-react';

type Mapping = {
  resource: string;
  endpoint: string;
  tables: string[];
  active: boolean;
  row_count: number;
};

type DataMapPayload = {
  status: 'healthy' | 'degraded';
  mappings: Mapping[];
  checked_at: string;
};

export default function DevStudioDataMapPanel() {
  const [data, setData] = useState<DataMapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/dev-studio/data-map', { cache: 'no-store' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${res.status}`);
      setData(payload as DataMapPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data map');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Studio data map</h2>
          {data && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                data.status === 'healthy' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}
            >
              {data.status}
            </span>
          )}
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
      {error && (
        <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</div>
      )}
      {loading && !data && (
        <div className="flex items-center gap-2 px-4 py-6 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading live table counts…
        </div>
      )}
      {data && (
        <table className="w-full text-xs">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-2 text-left font-medium text-slate-600">Resource</th>
              <th className="px-4 py-2 text-left font-medium text-slate-600">Backing tables</th>
              <th className="px-4 py-2 text-right font-medium text-slate-600">Rows</th>
              <th className="px-4 py-2 text-right font-medium text-slate-600">State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.mappings.map((m) => (
              <tr key={m.resource}>
                <td className="px-4 py-2">
                  <span className="font-medium text-slate-900">{m.resource}</span>
                  <span className="block font-mono text-[11px] text-slate-400">{m.endpoint}</span>
                </td>
                <td className="px-4 py-2 font-mono text-slate-600">{m.tables.join(', ')}</td>
                <td className="px-4 py-2 text-right text-slate-900">{m.row_count.toLocaleString()}</td>
                <td className="px-4 py-2 text-right">
                  <span className={m.active ? 'text-emerald-600' : 'text-red-600'}>
                    {m.active ? 'active' : 'unavailable'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && (
        <p className="px-4 py-2 text-[11px] text-slate-400">
          Checked {new Date(data.checked_at).toLocaleString('en-US')}
        </p>
      )}
    </section>
  );
}
