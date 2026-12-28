'use client';

import { useCallback, useEffect, useState } from 'react';

type ScheduleKind = 'goal' | 'job' | 'digest';
type ScheduleCadence = 'daily' | 'weekly';
type JobKind = 'studio' | 'browser';

type Schedule = {
  id: string;
  kind: ScheduleKind;
  title: string;
  goalId: string | null;
  prompt: string | null;
  jobKind: JobKind;
  cadence: ScheduleCadence;
  nextRunAt: string;
  lastRunAt: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

type GoalOption = { id: string; title: string; status: string };

const inputClass =
  'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none';

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function nextBriefFirstRun(): string {
  const next = new Date();
  next.setHours(7, 0, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function defaultFirstRun(): string {
  const next = new Date(Date.now() + 60 * 60 * 1000);
  next.setMinutes(0, 0, 0);
  const local = new Date(next.getTime() - next.getTimezoneOffset() * 60 * 1000);
  return local.toISOString().slice(0, 16);
}

export function InvictaSchedules() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [goals, setGoals] = useState<GoalOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState<ScheduleKind>('job');
  const [title, setTitle] = useState('');
  const [goalId, setGoalId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [jobKind, setJobKind] = useState<JobKind>('studio');
  const [cadence, setCadence] = useState<ScheduleCadence>('daily');
  const [firstRunAt, setFirstRunAt] = useState(defaultFirstRun);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [scheduleRes, goalRes] = await Promise.all([
        fetch('/api/apps/invicta/schedules', { cache: 'no-store' }),
        fetch('/api/apps/invicta/goals', { cache: 'no-store' }),
      ]);
      const scheduleData = await scheduleRes.json().catch(() => ({}));
      if (!scheduleRes.ok) throw new Error('schedules');
      setSchedules(scheduleData.schedules ?? []);
      if (goalRes.ok) {
        const goalData = await goalRes.json().catch(() => ({}));
        setGoals((goalData.goals ?? []).filter((goal: GoalOption) => goal.status === 'active'));
      }
      setError(null);
    } catch {
      setError('Your schedules could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          title,
          goalId: kind === 'goal' ? goalId : null,
          prompt: kind === 'digest' ? null : prompt,
          jobKind,
          cadence,
          firstRunAt: new Date(firstRunAt).toISOString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'That schedule could not be created.');
        return;
      }
      setTitle('');
      setPrompt('');
      setNotice('Schedule created. Invicta re-checks your permission, access, and credits every time it fires.');
      await load();
    } catch {
      setError('That schedule could not be created. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const hasDigest = schedules.some((schedule) => schedule.kind === 'digest');

  async function turnOnBrief() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'digest',
          title: 'Daily brief',
          goalId: null,
          prompt: null,
          jobKind: 'studio',
          cadence: 'daily',
          firstRunAt: nextBriefFirstRun(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'Your daily brief could not be turned on.');
        return;
      }
      setNotice('Your daily brief is on. It posts to your feed at 7:00 a.m. each day — jobs run, goals moving, credits left.');
      await load();
    } catch {
      setError('Your daily brief could not be turned on. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function setEnabled(schedule: Schedule, enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/schedules/${schedule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error('toggle');
      await load();
    } catch {
      setError('That schedule could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(schedule: Schedule) {
    if (!window.confirm(`Delete the schedule “${schedule.title}”? Its past firing record stays in your account history.`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/schedules/${schedule.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('delete');
      setNotice('Schedule deleted.');
      await load();
    } catch {
      setError('That schedule could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10" aria-label="Schedules">
      <h3 className="text-lg font-semibold text-neutral-900">Standing orders</h3>
      <p className="mt-1 text-sm text-neutral-600">
        Work Invicta does for you on a rhythm. Set a recurring job in your own words — say what you want done, and
        Invicta runs it daily or weekly and reports back in your feed. You can also keep a goal moving, or take a
        digest of everything Invicta did for you. Nothing fires on credit or access it does not still have when the
        time comes.
      </p>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
      )}
      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
      )}

      {loaded && !hasDigest && (
        <div className="mt-4 rounded-2xl border border-neutral-200 p-4 sm:p-5">
          <p className="text-sm font-semibold text-neutral-900">Your daily brief</p>
          <p className="mt-1 text-sm text-neutral-600">
            A short summary of your Invicta work — jobs run, goals moving, credits left — posted to your feed at
            7:00 a.m. each day.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void turnOnBrief()}
            className="mt-3 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Turning on…' : 'Turn on my daily brief'}
          </button>
        </div>
      )}

      <form onSubmit={submit} className="mt-4 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="invicta-schedule-kind" className="text-sm font-medium text-neutral-900">Kind</label>
            <select id="invicta-schedule-kind" value={kind} onChange={(event) => setKind(event.target.value as ScheduleKind)} className={inputClass}>
              <option value="job">Recurring job</option>
              <option value="digest">Digest to my feed</option>
              <option value="goal">Keep a goal moving</option>
            </select>
          </div>
          <div>
            <label htmlFor="invicta-schedule-cadence" className="text-sm font-medium text-neutral-900">Cadence</label>
            <select id="invicta-schedule-cadence" value={cadence} onChange={(event) => setCadence(event.target.value as ScheduleCadence)} className={inputClass}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
        </div>
        <div className="mt-3">
          <label htmlFor="invicta-schedule-title" className="text-sm font-medium text-neutral-900">Title</label>
          <input id="invicta-schedule-title" value={title} onChange={(event) => setTitle(event.target.value)} className={inputClass} maxLength={200} required placeholder={kind === 'digest' ? 'Morning digest' : 'What should this standing order be called?'} />
        </div>
        {kind === 'goal' && (
          <div className="mt-3">
            <label htmlFor="invicta-schedule-goal" className="text-sm font-medium text-neutral-900">Goal</label>
            <select id="invicta-schedule-goal" value={goalId} onChange={(event) => setGoalId(event.target.value)} className={inputClass} required>
              <option value="">Choose one of your active goals…</option>
              {goals.map((goal) => (
                <option key={goal.id} value={goal.id}>{goal.title}</option>
              ))}
            </select>
          </div>
        )}
        {kind !== 'digest' && (
          <>
            <div className="mt-3">
              <label htmlFor="invicta-schedule-prompt" className="text-sm font-medium text-neutral-900">
                {kind === 'goal' ? 'Direction for each run (optional — the goal itself is used when blank)' : 'Your job, in your own words'}
              </label>
              <textarea id="invicta-schedule-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} className={inputClass} rows={3} maxLength={4000} required={kind === 'job'} placeholder={kind === 'job' ? 'Say it the way you would say it to a person — for example: Check my website for anything broken, fix what you find, and tell me what changed.' : undefined} />
            </div>
            <div className="mt-3">
              <label htmlFor="invicta-schedule-job-kind" className="text-sm font-medium text-neutral-900">Job type</label>
              <select id="invicta-schedule-job-kind" value={jobKind} onChange={(event) => setJobKind(event.target.value as JobKind)} className={inputClass}>
                <option value="studio">Studio job</option>
                <option value="browser">Browser job</option>
              </select>
            </div>
          </>
        )}
        <div className="mt-3">
          <label htmlFor="invicta-schedule-first" className="text-sm font-medium text-neutral-900">First run</label>
          <input id="invicta-schedule-first" type="datetime-local" value={firstRunAt} onChange={(event) => setFirstRunAt(event.target.value)} className={inputClass} required />
        </div>
        <button type="submit" disabled={busy} className="mt-4 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'Saving…' : 'Create standing order'}
        </button>
      </form>

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your schedules…</p>
      ) : schedules.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">No standing orders yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {schedules.map((schedule) => (
            <li key={schedule.id} className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold capitalize text-neutral-700">{schedule.kind}</span>
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold capitalize text-neutral-700">{schedule.cadence}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${schedule.enabled ? 'bg-emerald-100 text-emerald-900' : 'bg-neutral-200 text-neutral-600'}`}>{schedule.enabled ? 'On' : 'Paused'}</span>
              </div>
              <p className="mt-2 text-sm font-semibold text-neutral-900">{schedule.title}</p>
              {schedule.prompt && <p className="mt-0.5 text-sm text-neutral-600">{schedule.prompt}</p>}
              <p className="mt-1 text-xs text-neutral-500">
                Next run: {formatDateTime(schedule.nextRunAt)} · Last run: {formatDateTime(schedule.lastRunAt)}
              </p>
              <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
                <button type="button" disabled={busy} onClick={() => void setEnabled(schedule, !schedule.enabled)} className="text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4 disabled:opacity-50">
                  {schedule.enabled ? 'Pause' : 'Resume'}
                </button>
                <button type="button" disabled={busy} onClick={() => void remove(schedule)} className="text-red-700 underline underline-offset-4 disabled:opacity-50">Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
