'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Wrench } from 'lucide-react';

type CourseGap = {
  type: string;
  program_name: string | null;
  course_title: string | null;
  module_title: string | null;
  severity: 'critical' | 'high' | 'medium' | 'low';
  description: string;
  recommendation: string;
};

type GapsPayload = {
  gaps: CourseGap[];
  summary?: Record<string, number>;
};

const SEVERITY_STYLES: Record<CourseGap['severity'], string> = {
  critical: 'bg-red-50 text-red-700',
  high: 'bg-amber-50 text-amber-700',
  medium: 'bg-yellow-50 text-yellow-700',
  low: 'bg-slate-100 text-slate-600',
};

export default function CourseGapsPanel() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<GapsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createResult, setCreateResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/dev-studio/course-gaps', { cache: 'no-store' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${res.status}`);
      setData(payload as GapsPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gap detection failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && !data && !loading) void load();
  }, [open, data, loading, load]);

  async function createDraftJobs() {
    setCreating(true);
    setCreateResult(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/dev-studio/course-gaps', { method: 'POST' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${res.status}`);
      const p = payload as { gaps_found?: number; jobs_created?: number; jobs_skipped?: number };
      setCreateResult(
        `${p.jobs_created ?? 0} draft job(s) created from ${p.gaps_found ?? 0} gap(s); ${p.jobs_skipped ?? 0} skipped (already drafted).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Draft job creation failed');
    } finally {
      setCreating(false);
    }
  }

  const gapCount = data?.gaps.length;

  return (
    <section className="shrink-0 border-b border-amber-200 bg-amber-50/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <Wrench className="h-4 w-4 text-amber-600" />
        <span className="text-sm font-semibold text-slate-800">Course gaps</span>
        <span className="text-xs text-slate-500">
          {loading
            ? 'Detecting…'
            : gapCount != null
              ? `${gapCount} gap(s) detected across published programs`
              : 'Detect missing modules, lessons, quizzes, videos, and workbooks'}
        </span>
        {open ? (
          <ChevronUp className="ml-auto h-4 w-4 text-slate-500" />
        ) : (
          <ChevronDown className="ml-auto h-4 w-4 text-slate-500" />
        )}
      </button>

      {open && (
        <div className="border-t border-amber-200 px-3 py-3">
          {error && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          )}
          {createResult && (
            <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {createResult}
            </div>
          )}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running gap detection…
            </div>
          )}
          {data && (
            <>
              <div className="mb-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void createDraftJobs()}
                  disabled={creating || !data.gaps.length}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  {creating ? 'Creating…' : 'Create draft fix jobs'}
                </button>
                <button
                  type="button"
                  onClick={() => void load()}
                  disabled={loading}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white disabled:opacity-50"
                >
                  Re-run detection
                </button>
              </div>
              {!data.gaps.length ? (
                <p className="text-xs text-slate-500">No gaps detected — every published program is complete.</p>
              ) : (
                <ul className="max-h-64 space-y-2 overflow-auto pr-1">
                  {data.gaps.map((gap, i) => (
                    <li key={i} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${SEVERITY_STYLES[gap.severity]}`}>
                          {gap.severity}
                        </span>
                        <span className="font-medium text-slate-900">
                          {gap.program_name ?? 'Program'}
                          {gap.course_title ? ` · ${gap.course_title}` : ''}
                          {gap.module_title ? ` · ${gap.module_title}` : ''}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">{gap.type}</span>
                      </div>
                      <p className="mt-1 text-slate-600">{gap.description}</p>
                      <p className="mt-0.5 text-slate-500">Fix: {gap.recommendation}</p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
