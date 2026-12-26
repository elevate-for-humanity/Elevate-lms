'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { INVICTA_CREDIT_COSTS } from '@/lib/invicta/credit-policy';

/**
 * Invicta hub — Chat home.
 *
 * The thread is the customer's conversation with the studio: plain
 * messages are saved to the thread, and a message can also direct a
 * job (metered in credits, planned and run like any Studio job). Job
 * cards render beneath the message that started them from the jobs
 * map the chat endpoint returns alongside the messages.
 */

type ChatMessage = {
  id: string;
  role: 'customer' | 'studio';
  body: string;
  run_id: string | null;
  created_at: string;
};

type ChatJob = {
  id: string;
  goal: string;
  status: string;
  preview_url: string | null;
  created_at: string;
  completed_at: string | null;
  kind: 'studio' | 'browser';
  steps: { total: number; completed: number };
};

type ChatResponse = {
  messages: ChatMessage[];
  jobs: Record<string, ChatJob>;
};

type SpaceOption = { id: string; name: string };
type GoalOption = { id: string; title: string; status: string };

type JobError = {
  error: string;
  code?: string;
  upgradeUrl?: string;
  connectUrl?: string;
  waiting?: boolean;
  runId?: string;
};

const POLL_INTERVAL_MS = 8000;
const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);

const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;
const STUDIO_JOB_COST = CREDIT_COSTS.studio_job;
const BROWSER_JOB_COST = CREDIT_COSTS.browser_job;

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function jobStatusClasses(status: string): string {
  if (status === 'completed') return 'bg-emerald-100 text-emerald-900';
  if (status === 'failed' || status === 'canceled') return 'bg-red-100 text-red-900';
  return 'bg-amber-100 text-amber-900';
}

export function InvictaChat({ onOpenStudio }: { onOpenStudio: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [jobs, setJobs] = useState<Record<string, ChatJob>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [body, setBody] = useState('');
  const [direct, setDirect] = useState(false);
  const [kind, setKind] = useState<'studio' | 'browser'>('studio');
  const [targetContext, setTargetContext] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [goalId, setGoalId] = useState('');
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [goals, setGoals] = useState<GoalOption[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<JobError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadChat = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/chat', { cache: 'no-store' });
      if (!res.ok) throw new Error('chat');
      const data = (await res.json()) as ChatResponse;
      setMessages(data.messages ?? []);
      setJobs(data.jobs ?? {});
      setLoadError(null);
    } catch {
      setLoadError('Your conversation could not be refreshed. Retrying automatically.');
    } finally {
      setLoaded(true);
    }
  }, []);

  const loadOptions = useCallback(async () => {
    try {
      const [spacesRes, goalsRes] = await Promise.all([
        fetch('/api/apps/invicta/spaces', { cache: 'no-store' }),
        fetch('/api/apps/invicta/goals', { cache: 'no-store' }),
      ]);
      if (spacesRes.ok) {
        const data = (await spacesRes.json()) as { spaces?: SpaceOption[] };
        setSpaces(data.spaces ?? []);
      }
      if (goalsRes.ok) {
        const data = (await goalsRes.json()) as { goals?: GoalOption[] };
        setGoals((data.goals ?? []).filter((goal) => goal.status === 'active'));
      }
    } catch {
      // Selects are optional context; the composer works without them.
    }
  }, []);

  useEffect(() => {
    void loadChat();
    void loadOptions();
    pollRef.current = setInterval(() => {
      void loadChat();
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadChat, loadOptions]);

  const jobCost = kind === 'browser' ? BROWSER_JOB_COST : STUDIO_JOB_COST;

  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setSendError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          body: trimmed,
          direct,
          ...(direct
            ? {
                kind,
                ...(kind === 'browser' && targetContext.trim()
                  ? { targetContext: targetContext.trim() }
                  : {}),
                ...(spaceId ? { spaceId } : {}),
                ...(goalId ? { goalId } : {}),
              }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSendError({
          error: typeof data?.error === 'string' ? data.error : 'Your message could not be sent.',
          code: typeof data?.code === 'string' ? data.code : undefined,
          upgradeUrl: typeof data?.upgradeUrl === 'string' ? data.upgradeUrl : undefined,
          connectUrl: typeof data?.connectUrl === 'string' ? data.connectUrl : undefined,
        });
        return;
      }
      if (data?.jobError) {
        const jobError = data.jobError as JobError;
        setSendError({
          error: jobError.error,
          code: jobError.code,
          upgradeUrl: jobError.upgradeUrl,
          connectUrl: jobError.connectUrl,
          waiting: jobError.waiting,
          runId: jobError.runId,
        });
      } else if (data?.job) {
        const job = data.job as { creditCost?: number; plan?: { stepCount?: number } };
        setNotice(
          `Workspace verification recorded — ${job.creditCost ?? 0} credits charged. No model or code execution.`,
        );
      }
      setBody('');
      if (kind === 'browser') setTargetContext('');
      await loadChat();
    } catch {
      setSendError({ error: 'Your message could not be sent. Check your connection and try again.' });
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <h2 className="text-lg font-semibold text-neutral-900">Chat with the studio</h2>
      <p className="mt-1 text-sm text-neutral-600">
        Plain messages are saved to this thread and the studio answers here — no account connection is ever needed to
        chat or ask questions. Tick the box to direct a job from a message — job directives are metered in credits. A
        job that needs your own repository or project asks for the connection at that point and waits, free of
        charge, until you connect.
      </p>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      <div className="mt-4 space-y-4">
        {!loaded ? (
          <p className="text-sm text-neutral-600">Loading your conversation…</p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-neutral-600">
            No messages yet. Say hello, or direct your first job from the composer below.
          </p>
        ) : (
          messages.map((message) => {
            const job = message.run_id ? jobs[message.run_id] : undefined;
            const isCustomer = message.role === 'customer';
            return (
              <div key={message.id} className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[75%] ${
                    isCustomer
                      ? 'bg-neutral-900 text-white'
                      : 'border border-neutral-200 bg-neutral-50 text-neutral-900'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{message.body}</p>
                  <p className={`mt-1 text-xs ${isCustomer ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    {formatDate(message.created_at)}
                  </p>
                </div>
                {/* The job card hangs off the customer's directive; the
                    studio receipt carries the same run_id but is text. */}
                {job && isCustomer && (
                  <div className="mt-2 w-full max-w-[85%] rounded-xl border border-neutral-200 bg-white px-4 py-3 sm:max-w-[75%]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          job.kind === 'browser' ? 'bg-indigo-100 text-indigo-900' : 'bg-neutral-200 text-neutral-700'
                        }`}
                      >
                        {job.kind === 'browser' ? 'Browser task' : 'Studio job'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${jobStatusClasses(job.status)}`}
                      >
                        {job.status}
                      </span>
                      <span className="text-xs text-neutral-500">
                        {job.steps.completed}/{job.steps.total} steps · {formatDate(job.created_at)}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm font-medium text-neutral-900">{job.goal}</p>
                    {TERMINAL_JOB_STATUSES.has(job.status) && job.completed_at && (
                      <p className="mt-1 text-xs text-neutral-500">Finished {formatDate(job.completed_at)}</p>
                    )}
                    <button
                      type="button"
                      onClick={onOpenStudio}
                      className="mt-2 text-sm font-semibold text-neutral-900 underline"
                    >
                      Open in Studio
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={sendMessage} className="mt-6 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <label htmlFor="invicta-chat-body" className="sr-only">
          Message
        </label>
        <textarea
          id="invicta-chat-body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={4}
          maxLength={4000}
          placeholder="Message the studio, or describe the job you want done…"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
        />

        <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-medium text-neutral-900">
          <input
            type="checkbox"
            checked={direct}
            onChange={(event) => setDirect(event.target.checked)}
            className="h-4 w-4"
          />
          Direct a job from this message
        </label>

        {direct && (
          <div className="mt-3 space-y-3">
            <fieldset>
              <legend className="text-sm font-medium text-neutral-900">Job type</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${
                    kind === 'studio' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <input
                      type="radio"
                      name="invicta-chat-kind"
                      value="studio"
                      checked={kind === 'studio'}
                      onChange={() => setKind('studio')}
                    />
                    Studio build / repair
                  </span>
                  <span className="mt-1 text-xs text-neutral-600">
                    Code work — {STUDIO_JOB_COST} credits per job. If it needs your connected workspace, it asks at
                    that point and waits free of charge.
                  </span>
                </label>
                <label
                  className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${
                    kind === 'browser' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <input
                      type="radio"
                      name="invicta-chat-kind"
                      value="browser"
                      checked={kind === 'browser'}
                      onChange={() => setKind('browser')}
                    />
                    Browser task
                  </span>
                  <span className="mt-1 text-xs text-neutral-600">
                    Invicta carries out a task in a browser session for you — {BROWSER_JOB_COST} credits per task.
                  </span>
                </label>
              </div>
            </fieldset>

            {kind === 'browser' && (
              <div>
                <label htmlFor="invicta-chat-target" className="text-sm font-medium text-neutral-900">
                  Target site / account
                </label>
                <input
                  id="invicta-chat-target"
                  type="text"
                  value={targetContext}
                  onChange={(event) => setTargetContext(event.target.value)}
                  maxLength={1000}
                  placeholder="e.g. supplier.example.com — my connected supplier account"
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="invicta-chat-space" className="text-sm font-medium text-neutral-900">
                  Space (optional)
                </label>
                <select
                  id="invicta-chat-space"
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
              <div>
                <label htmlFor="invicta-chat-goal" className="text-sm font-medium text-neutral-900">
                  Goal (optional)
                </label>
                <select
                  id="invicta-chat-goal"
                  value={goalId}
                  onChange={(event) => setGoalId(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
                >
                  <option value="">No goal</option>
                  {goals.map((goal) => (
                    <option key={goal.id} value={goal.id}>
                      {goal.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {sendError && (
          <p
            role={sendError.waiting ? 'status' : 'alert'}
            className={`mt-3 rounded-lg px-3 py-2 text-sm ${
              sendError.waiting ? 'bg-amber-50 text-amber-900' : 'bg-red-50 text-red-800'
            }`}
          >
            {sendError.error}{' '}
            {sendError.connectUrl ? (
              <a href={sendError.connectUrl} className="font-semibold underline">
                {sendError.waiting ? 'Connect accounts' : 'Connect your accounts'}
              </a>
            ) : sendError.upgradeUrl ? (
              <a href={sendError.upgradeUrl} className="font-semibold underline">
                View plans and credits
              </a>
            ) : null}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={sending || !body.trim()}
          className="mt-3 w-full rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto"
        >
          {sending ? 'Sending…' : direct ? `Send & start job — ${jobCost} credits` : 'Send message'}
        </button>
      </form>
    </div>
  );
}
