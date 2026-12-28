'use client';

import { useCallback, useEffect, useState } from 'react';
import { InvictaSchedules } from './InvictaSchedules';

/**
 * Invicta hub — Goals.
 *
 * A goal is an outcome the customer is working toward; jobs attach to
 * it and the goal's progress is the share of its attached jobs that
 * completed. The goals endpoint reports progress counts only, so the
 * cards show those counts and the attach control — no per-goal run
 * list is invented here.
 */

type Goal = {
  id: string;
  title: string;
  detail: string | null;
  target_date: string | null;
  status: string;
  space_id: string | null;
  created_at: string;
  updated_at: string;
  progress: { total: number; completed: number };
};

type SpaceOption = { id: string; name: string };
type JobOption = { id: string; goal: string; status: string };

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

const inputClass =
  'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none';

function statusChipClasses(status: string): string {
  if (status === 'achieved') return 'bg-emerald-100 text-emerald-900';
  if (status === 'archived') return 'bg-neutral-200 text-neutral-600';
  return 'bg-neutral-100 text-neutral-800';
}

function GoalCard({
  goal,
  jobs,
  onChanged,
}: {
  goal: Goal;
  jobs: JobOption[];
  onChanged: () => void;
}) {
  const [attachRunId, setAttachRunId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { total, completed } = goal.progress;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

  async function attachRun() {
    if (!attachRunId || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/apps/invicta/goals/${goal.id}/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: attachRunId }),
      });
      if (!res.ok) throw new Error('attach');
      setAttachRunId('');
      setNotice('Job attached to this goal.');
      onChanged();
    } catch {
      setError('That job could not be attached. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/apps/invicta/goals/${goal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error('status');
      onChanged();
    } catch {
      setError('The goal status could not be updated. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-semibold text-neutral-900">{goal.title}</h3>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${statusChipClasses(goal.status)}`}>
          {goal.status}
        </span>
      </div>
      {goal.detail && <p className="mt-1 text-sm text-neutral-600">{goal.detail}</p>}
      {goal.target_date && (
        <p className="mt-1 text-xs text-neutral-500">Target date: {formatDate(goal.target_date)}</p>
      )}

      <div className="mt-3">
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-neutral-200"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={completed}
          aria-label={`Goal progress: ${completed} of ${total} attached jobs completed`}
        >
          <div className="h-full rounded-full bg-neutral-900" style={{ width: `${percent}%` }} />
        </div>
        <p className="mt-1 text-sm text-neutral-600">
          {total === 0
            ? 'No jobs attached yet'
            : `${completed} of ${total} attached jobs completed`}
        </p>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-52 flex-1">
          <label htmlFor={`invicta-goal-attach-${goal.id}`} className="text-sm font-medium text-neutral-900">
            Attach one of your jobs
          </label>
          <select
            id={`invicta-goal-attach-${goal.id}`}
            value={attachRunId}
            onChange={(event) => setAttachRunId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
          >
            <option value="">Choose a job…</option>
            {jobs.map((job) => (
              <option key={job.id} value={job.id}>
                {job.goal} ({job.status})
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => void attachRun()}
          disabled={busy || !attachRunId}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Attach
        </button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {goal.status === 'active' && (
          <>
            <button
              type="button"
              onClick={() => void setStatus('achieved')}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
            >
              Mark achieved
            </button>
            <button
              type="button"
              onClick={() => void setStatus('archived')}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
            >
              Archive
            </button>
          </>
        )}
        {goal.status === 'achieved' && (
          <>
            <button
              type="button"
              onClick={() => void setStatus('active')}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
            >
              Reactivate
            </button>
            <button
              type="button"
              onClick={() => void setStatus('archived')}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
            >
              Archive
            </button>
          </>
        )}
        {goal.status === 'archived' && (
          <button
            type="button"
            onClick={() => void setStatus('active')}
            disabled={busy}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
          >
            Reactivate
          </button>
        )}
      </div>
    </li>
  );
}

export function InvictaGoals() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadGoals = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/goals', { cache: 'no-store' });
      if (!res.ok) throw new Error('goals');
      const data = (await res.json()) as { goals?: Goal[] };
      setGoals(data.goals ?? []);
      setLoadError(null);
    } catch {
      setLoadError('Your goals could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadGoals();
    (async () => {
      try {
        const [spacesRes, jobsRes] = await Promise.all([
          fetch('/api/apps/invicta/spaces', { cache: 'no-store' }),
          fetch('/api/apps/invicta/jobs', { cache: 'no-store' }),
        ]);
        if (spacesRes.ok) {
          const data = (await spacesRes.json()) as { spaces?: SpaceOption[] };
          setSpaces(data.spaces ?? []);
        }
        if (jobsRes.ok) {
          const data = (await jobsRes.json()) as { jobs?: JobOption[] };
          setJobs(data.jobs ?? []);
        }
      } catch {
        // Selects are supplementary; goals still render.
      }
    })();
  }, [loadGoals]);

  async function createGoal(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch('/api/apps/invicta/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmed,
          ...(detail.trim() ? { detail: detail.trim() } : {}),
          ...(targetDate ? { targetDate } : {}),
          ...(spaceId ? { spaceId } : {}),
        }),
      });
      if (!res.ok) throw new Error('create');
      setTitle('');
      setDetail('');
      setTargetDate('');
      setSpaceId('');
      await loadGoals();
    } catch {
      setCreateError('This goal could not be created. Try again in a moment.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <h2 className="text-lg font-semibold text-neutral-900">Goals</h2>
      <p className="mt-1 text-sm text-neutral-600">
        Name the outcome you are working toward, then attach the jobs that move it. Progress counts the attached
        jobs that completed.
      </p>

      <form onSubmit={createGoal} className="mt-4 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-neutral-900">New goal</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="invicta-goal-new-title" className="text-sm font-medium text-neutral-900">
              Title
            </label>
            <input
              id="invicta-goal-new-title"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Launch the spring promotion"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-goal-new-detail" className="text-sm font-medium text-neutral-900">
              Detail
            </label>
            <input
              id="invicta-goal-new-detail"
              type="text"
              value={detail}
              onChange={(event) => setDetail(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-goal-new-date" className="text-sm font-medium text-neutral-900">
              Target date
            </label>
            <input
              id="invicta-goal-new-date"
              type="date"
              value={targetDate}
              onChange={(event) => setTargetDate(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-goal-new-space" className="text-sm font-medium text-neutral-900">
              Space (optional)
            </label>
            <select
              id="invicta-goal-new-space"
              value={spaceId}
              onChange={(event) => setSpaceId(event.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
            >
              <option value="">No space</option>
              {spaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {createError && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {createError}
          </p>
        )}
        <button
          type="submit"
          disabled={creating || !title.trim()}
          className="mt-3 rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create goal'}
        </button>
      </form>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your goals…</p>
      ) : goals.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">No goals yet. Create your first goal above.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {goals.map((goal) => (
            <GoalCard key={goal.id} goal={goal} jobs={jobs} onChanged={() => void loadGoals()} />
          ))}
        </ul>
      )}

      <InvictaSchedules />
    </div>
  );
}

