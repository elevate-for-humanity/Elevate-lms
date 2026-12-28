'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ListTodo, RefreshCw, CheckCircle, XCircle, Clock, ShieldAlert } from 'lucide-react';

import { RETIRED_OPENHANDS_TOOL } from '@/lib/devstudio/os/types';

interface Task {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  requires_approval: boolean;
  approval_reason: string | null;
  ai_agents: { name: string; role: string } | null;
  created_at: string;
  source?: 'ai_task' | 'agentic_build';
  project_id?: string;
  error_message?: string | null;
  credits_used?: number;
  tool_name?: string | null;
  trace_id?: string | null;
  result_json?: Record<string, unknown> | null;
}

export default function TasksClient({
  embedded = false,
  conversationId,
}: {
  embedded?: boolean;
  conversationId?: string | null;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [parisQueue, setParisQueue] = useState<{ queued: number; inProgress: number; inProcessRuns: number; openCrewTasks: number } | null>(null);
  const [view, setView] = useState<'current' | 'closed' | 'all' | 'conversation'>('current');
  const history = view === 'all' || view === 'conversation';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const latestRequest = useRef(0);
  const fetchTasks = useCallback(async () => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    try {
      const query = new URLSearchParams({ view: history ? 'openhands-history' : 'current' });
      if (!history) query.set('queue', view === 'closed' ? 'closed' : 'open');
      if (conversationId && view !== 'all') query.set('conversationId', conversationId);
      if (history) query.set('limit', '100');
      const res = await fetch(`/api/admin/dev-studio/tasks?${query}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(await res.text());
      const json = await res.json();
      if (requestId !== latestRequest.current) return;
      setTasks(json.tasks ?? []);
      if (json.parisQueue) setParisQueue(json.parisQueue);
      setError(null);
    } catch (e: unknown) {
      if (requestId === latestRequest.current) setError(e instanceof Error ? e.message : 'Failed to load tasks');
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [conversationId, history, view]);

  function changeView(next: typeof view) {
    latestRequest.current += 1;
    setTasks([]);
    setActionError(null);
    setView(next);
  }

  async function approveTask(id: string) {
    setActionError(null);
    try {
      const task = tasks.find((candidate) => candidate.id === id);
      const response = task?.source === 'agentic_build' && task.project_id
        ? await fetch('/api/admin/dev-studio/course-agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resume-after-review', projectId: task.project_id }),
        })
        : await fetch(`/api/admin/dev-studio/tasks/${id}/approve`, { method: 'POST' });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.error === 'string' ? result.error : 'Task approval could not be confirmed.');
      }
      await fetchTasks();
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : 'Task approval could not be confirmed.');
    }
  }

  async function cancelTask(id: string) {
    await fetch(`/api/admin/dev-studio/tasks/${id}/cancel`, { method: 'POST' });
    fetchTasks();
  }

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (active) await fetchTasks();
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => {
      active = false;
      latestRequest.current += 1;
      window.clearInterval(timer);
    };
  }, [fetchTasks]);

  const STATUS_STYLES: Record<string, { icon: typeof Clock; color: string; bg: string }> = {
    pending: { icon: Clock, color: 'text-slate-500', bg: 'bg-slate-100' },
    queued: { icon: Clock, color: 'text-cyan-700', bg: 'bg-cyan-50' },
    awaiting_approval: { icon: ShieldAlert, color: 'text-amber-600', bg: 'bg-amber-50' },
    approved: { icon: CheckCircle, color: 'text-blue-600', bg: 'bg-blue-50' },
    running: { icon: RefreshCw, color: 'text-blue-600', bg: 'bg-blue-50' },
    completed: { icon: CheckCircle, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    failed: { icon: XCircle, color: 'text-red-600', bg: 'bg-red-50' },
    rolled_back: { icon: XCircle, color: 'text-slate-500', bg: 'bg-slate-100' },
    cancelled: { icon: XCircle, color: 'text-slate-500', bg: 'bg-slate-100' },
  };

  return (
    <div className={`${embedded ? 'h-full overflow-y-auto' : 'min-h-screen'} bg-white`}>
      {/* Hero Section */}
      {!embedded ? (
        <div className="relative h-[220px] w-full overflow-hidden bg-slate-950">
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950 via-violet-950 to-slate-900" />
          <div className="absolute inset-0 flex items-center">
            <div className="max-w-5xl mx-auto px-6 w-full">
              <div className="flex items-center gap-3 mb-3">
                <ListTodo className="h-8 w-8 text-white/90" />
                <span className="text-xs font-semibold tracking-widest uppercase bg-white/20 backdrop-blur-sm px-3 py-1 rounded-full text-white">
                  Task Runner
                </span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight">
                AI Tasks
              </h1>
              <p className="text-purple-100 text-lg mt-2 max-w-2xl">
                LIZZY execution history, progress, evidence, and verified results.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Content Section */}
      <div className={`mx-auto max-w-5xl px-6 ${embedded ? 'py-5' : 'py-10'}`}>
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">
            {tasks.length} {history ? 'historical OpenHands' : view === 'closed' ? 'closed' : 'open'} tasks
            {parisQueue && (
              <span className="mt-1 block font-medium text-slate-700">
                PARIS repair queue: {parisQueue.queued} queued · {parisQueue.inProgress} in progress ·{' '}
                {parisQueue.inProcessRuns} in-process runs · {parisQueue.openCrewTasks} open crew tasks
              </span>
            )}
          </p>
          {!history && (
            <button
              type="button"
              onClick={() => changeView(view === 'closed' ? 'current' : 'closed')}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
            >
              {view === 'closed' ? 'Open tasks' : 'Completed and cancelled'}
            </button>
          )}
          <button
            type="button"
            aria-pressed={history}
            onClick={() => changeView(history ? 'current' : 'all')}
            className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
          >
            OpenHands history
          </button>
          {history && conversationId && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              History scope
              <select
                value={view}
                onChange={event => changeView(event.target.value === 'conversation' ? 'conversation' : 'all')}
                className="rounded border border-slate-300 px-2 py-1"
              >
                <option value="all">All accessible history</option>
                <option value="conversation">This conversation</option>
              </select>
            </label>
          )}
          <button
            onClick={fetchTasks}
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700 mb-6">
            {error}
          </div>
        )}

        {actionError && (
          <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800 mb-6">
            {actionError}
          </div>
        )}

        {/* Tasks Timeline */}
        <div className="relative space-y-4">
          <div className="absolute left-[23px] top-4 bottom-4 w-0.5 bg-slate-200" />
          {tasks.map((task) => {
            const historical = task.tool_name === RETIRED_OPENHANDS_TOOL;
            const style = historical ? STATUS_STYLES.cancelled : STATUS_STYLES[task.status] ?? STATUS_STYLES.pending;
            const Icon = style.icon;
            return (
              <div key={task.id} className="relative pl-14">
                <div
                  className={`absolute left-2 top-4 flex h-10 w-10 items-center justify-center rounded-full ${style.bg} ring-4 ring-white`}
                >
                  <Icon className={`h-5 w-5 ${style.color}`} />
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md transition">
                  <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="w-full min-w-0 flex-1 overflow-hidden">
                      <p className="font-bold text-slate-900">{task.title}</p>
                      {task.ai_agents && (
                        <p className="text-sm text-slate-500 mt-0.5">
                          Agent: {task.ai_agents.name}
                        </p>
                      )}
                      {task.approval_reason && (
                        <p className="mt-2 inline-block rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-700 font-medium">
                          {historical ? 'Recorded approval reason' : 'Requires approval'}: {task.approval_reason}
                        </p>
                      )}
                      {task.description && (
                        <p className="mt-2 line-clamp-3 text-sm text-slate-600">
                          {task.description}
                        </p>
                      )}
                      {task.error_message && (
                        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                          {task.error_message}
                        </p>
                      )}
                      <p className="mt-2 break-words font-mono text-[10px] text-slate-500">
                        {task.tool_name || 'advisory'} · Task ID: {task.id}
                        {task.trace_id && task.trace_id !== task.id
                          ? ` · Trace ID: ${task.trace_id}`
                          : ''}
                      </p>
                      {task.result_json && (
                        <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                          <summary className="cursor-pointer font-semibold text-slate-700">
                            Task evidence
                          </summary>
                          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap text-[10px] text-slate-600">
                            {JSON.stringify(task.result_json, null, 2)}
                          </pre>
                        </details>
                      )}
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0 sm:justify-end">
                      {!historical && task.status === 'awaiting_approval' && (
                        <>
                          <button
                            onClick={() => approveTask(task.id)}
                            className="min-h-11 flex-1 rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 sm:flex-none"
                          >
                            Approve
                          </button>
                          {task.source !== 'agentic_build' && (
                            <button
                              onClick={() => cancelTask(task.id)}
                              className="min-h-11 flex-1 rounded-full bg-red-100 px-4 py-2 text-xs font-bold text-red-700 transition hover:bg-red-200 sm:flex-none"
                            >
                              Reject and cancel
                            </button>
                          )}
                        </>
                      )}
                      {!historical && task.source !== 'agentic_build' &&
                        ['queued', 'running'].includes(task.status) && (
                          <button
                            onClick={() => cancelTask(task.id)}
                            className="min-h-11 flex-1 rounded-full bg-red-100 px-4 py-2 text-xs font-bold text-red-700 transition hover:bg-red-200 sm:flex-none"
                          >
                            Cancel
                          </button>
                        )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 mt-3 text-xs text-slate-400">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-medium capitalize ${style.bg} ${style.color}`}
                    >
                      {historical ? 'Retired OpenHands · recorded as ' : ''}{task.status.replace(/_/g, ' ')}
                    </span>
                    <span>{new Date(task.created_at).toLocaleString()}</span>
                    {task.source === 'agentic_build' && (
                      <span>
                        Course Builder
                        {typeof task.credits_used === 'number'
                          ? ` · ${task.credits_used} credits`
                          : ''}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {!loading && tasks.length === 0 && !error && (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 py-16 text-center">
            <ListTodo className="mx-auto h-12 w-12 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-500">No tasks yet</p>
          </div>
        )}
      </div>
    </div>
  );
}
