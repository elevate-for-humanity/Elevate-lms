'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Invicta hub — Ideas.
 *
 * Suggestions PARIS raises from the customer's own jobs, goals, and
 * spaces. A job idea starts the job in one tap (metered like any
 * other job); a link idea navigates — in-hub links switch tabs,
 * anything else is a plain anchor.
 */

type IdeaAction =
  | { type: 'job'; goal: string; kind: string; spaceId?: string; goalId?: string }
  | { type: 'link'; href: string; label: string };

type Idea = {
  key: string;
  title: string;
  body: string;
  action: IdeaAction;
};

type ActError = {
  error: string;
  code?: string;
  upgradeUrl?: string;
  connectUrl?: string;
};

export function InvictaIdeas({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [notices, setNotices] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, ActError>>({});

  const loadIdeas = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/ideas', { cache: 'no-store' });
      if (!res.ok) throw new Error('ideas');
      const data = (await res.json()) as { ideas?: Idea[] };
      setIdeas(data.ideas ?? []);
      setLoadError(null);
    } catch {
      setLoadError('Suggestions could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadIdeas();
  }, [loadIdeas]);

  async function actOnIdea(idea: Idea) {
    if (pendingKey) return;
    setPendingKey(idea.key);
    setErrors((prev) => {
      const next = { ...prev };
      delete next[idea.key];
      return next;
    });
    try {
      const res = await fetch('/api/apps/invicta/ideas/act', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ideaKey: idea.key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors((prev) => ({
          ...prev,
          [idea.key]: {
            error: typeof data?.error === 'string' ? data.error : 'This job could not be started.',
            code: typeof data?.code === 'string' ? data.code : undefined,
            upgradeUrl: typeof data?.upgradeUrl === 'string' ? data.upgradeUrl : undefined,
            connectUrl: typeof data?.connectUrl === 'string' ? data.connectUrl : undefined,
          },
        }));
        return;
      }
      setNotices((prev) => ({
        ...prev,
        [idea.key]: `Job started — ${typeof data?.creditCost === 'number' ? data.creditCost : 0} credits charged.`,
      }));
    } catch {
      setErrors((prev) => ({
        ...prev,
        [idea.key]: { error: 'This job could not be started. Check your connection and try again.' },
      }));
    } finally {
      setPendingKey(null);
    }
  }

  async function dismissIdea(idea: Idea) {
    try {
      const res = await fetch('/api/apps/invicta/ideas/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ideaKey: idea.key }),
      });
      if (!res.ok) throw new Error('dismiss');
      setIdeas((prev) => prev.filter((candidate) => candidate.key !== idea.key));
    } catch {
      setErrors((prev) => ({
        ...prev,
        [idea.key]: { error: 'This suggestion could not be dismissed. Try again in a moment.' },
      }));
    }
  }

  return (
    <div>
      <h2 className="text-lg font-semibold text-neutral-900">Ideas</h2>
      <p className="mt-1 text-sm text-neutral-600">
        Suggestions raised from your own work — start one as a job, follow it, or dismiss it.
      </p>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading suggestions…</p>
      ) : ideas.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">
          No suggestions right now — PARIS raises ideas from your own jobs, goals, and spaces as they develop.
        </p>
      ) : (
        <ul className="mt-4 space-y-4">
          {ideas.map((idea) => {
            const notice = notices[idea.key];
            const error = errors[idea.key];
            const action = idea.action;
            let actionButton: React.ReactNode;
            if (action.type === 'job') {
              actionButton = (
                <button
                  type="button"
                  onClick={() => void actOnIdea(idea)}
                  disabled={pendingKey !== null}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {pendingKey === idea.key ? 'Starting…' : 'Start this job'}
                </button>
              );
            } else if (action.href.startsWith('#')) {
              const href = action.href;
              actionButton = (
                <button
                  type="button"
                  onClick={() => onNavigate(href)}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  {action.label}
                </button>
              );
            } else {
              actionButton = (
                <a
                  href={action.href}
                  className="inline-flex items-center justify-center rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  {action.label}
                </a>
              );
            }
            return (
              <li key={idea.key} className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
                <h3 className="text-base font-semibold text-neutral-900">{idea.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-neutral-600">{idea.body}</p>

                {notice && (
                  <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                    <p role="status">{notice}</p>
                    <button
                      type="button"
                      onClick={() => onNavigate('#studio')}
                      className="mt-1 font-semibold underline"
                    >
                      Open Studio
                    </button>
                  </div>
                )}
                {error && (
                  <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                    {error.error}{' '}
                    {error.connectUrl ? (
                      <a href={error.connectUrl} className="font-semibold underline">
                        Connect your accounts
                      </a>
                    ) : error.upgradeUrl ? (
                      <a href={error.upgradeUrl} className="font-semibold underline">
                        View plans and credits
                      </a>
                    ) : null}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  {actionButton}
                  <button
                    type="button"
                    onClick={() => void dismissIdea(idea)}
                    className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900"
                  >
                    Dismiss
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
