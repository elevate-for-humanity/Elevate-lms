'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export type RecoveryScope = {
  conversationId: string;
  surface: 'learner' | 'portal';
  page: string;
  subjectId?: string;
};
type Turn = { role: 'assistant' | 'user'; content: string };
type Pending = { id: string; created: number };
const receiptTtl = 7 * 24 * 60 * 60 * 1000;
const delays = [0, 1500, 3500, 7500, 15000, 25000, 35000, 30000];
function stored(key: string): Pending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (
      value &&
      typeof value.id === 'string' &&
      /^[\w-]{8,128}$/.test(value.id) &&
      Number.isFinite(value.created) &&
      value.created > Date.now() - receiptTtl
    )
      return value;
    sessionStorage.removeItem(key);
  } catch {
    /* Private browsing can disable session storage. */
  }
  return null;
}
function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Persist just the opaque operation ID; private turns are read only from the authorized API. */
export function useParisReplyRecovery(
  scope: RecoveryScope | null,
  restore: (turns: Turn[]) => void,
  onAccessDenied?: () => void,
) {
  const [status, setStatus] = useState<'checking' | 'unavailable' | null>(null);
  const key = scope
    ? `paris:pending:${scope.surface}:${scope.subjectId || ''}:${scope.conversationId}`
    : null;
  const pending = useRef<Pending | null>(null);
  const active = useRef<{ controller: AbortController; done: Promise<void> } | null>(null);
  const callbacks = useRef({ restore, onAccessDenied });
  useEffect(() => { callbacks.current = { restore, onAccessDenied }; }, [restore, onAccessDenied]);
  const acknowledge = useCallback(
    (id: string) => {
      if (!key || pending.current?.id !== id) return;
      active.current?.controller.abort();
      pending.current = null;
      setStatus(null);
      try {
        if (stored(key)?.id === id) sessionStorage.removeItem(key);
      } catch {
        /* In-memory receipt is cleared. */
      }
    },
    [key],
  );
  const hasPending = useCallback(() => Boolean(key && (pending.current || stored(key))), [key]);
  const stopChecking = useCallback(() => {
    if (pending.current) acknowledge(pending.current.id);
  }, [acknowledge]);
  const remember = useCallback(
    (id: string) => {
      if (!key || hasPending()) return false;
      active.current?.controller.abort();
      setStatus(null);
      const receipt = { id, created: Date.now() };
      pending.current = receipt;
      try {
        sessionStorage.setItem(key, JSON.stringify(receipt));
      } catch {
        /* In-memory reconnect still works. */
      }
      return true;
    },
    [key, hasPending],
  );
  const { conversationId, surface, page, subjectId } = scope ?? {};
  const poll = useCallback(
    async (receipt: Pending, controller: AbortController) => {
      if (!conversationId || !surface || !page || controller.signal.aborted) return;
      const params = new URLSearchParams({ surface, conversationId, page, exchangeId: receipt.id });
      if (subjectId) params.set('subjectId', subjectId);
      setStatus('checking');
      try {
        for (const delay of delays) {
          if (delay) await wait(delay, controller.signal);
          controller.signal.throwIfAborted();
          try {
            const response = await fetch('/api/ai-chat?' + params, {
              method: 'GET',
              credentials: 'same-origin',
              cache: 'no-store',
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]),
            });
            controller.signal.throwIfAborted();
            if ([400, 401, 403, 409].includes(response.status)) {
              if (response.status === 401 || response.status === 403 ||
                  (response.status === 409 && (await response.json().catch(() => null))?.code === 'workspace_changed')) {
                if (!controller.signal.aborted) callbacks.current.onAccessDenied?.();
              }
              if (!controller.signal.aborted) acknowledge(receipt.id);
              return;
            }
            if (!response.ok) continue;
            const body = await response.json();
            controller.signal.throwIfAborted();
            if (body.exchangeId !== receipt.id || body.exchangeStatus !== 'saved') continue;
            if (
              !Array.isArray(body.messages) ||
              typeof body.question !== 'string' ||
              typeof body.reply !== 'string'
            )
              continue;
            const turns: Turn[] = body.messages.filter(
              (m: Turn) =>
                m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string',
            );
            // A recovered exchange can fall outside the current history window after concurrent activity.
            // Present the exact saved exchange on its own when it is not in that page of history.
            const includes = turns.some(
              (t, i) =>
                t.role === 'user' &&
                t.content === body.question &&
                turns[i + 1]?.role === 'assistant' &&
                turns[i + 1]?.content === body.reply,
            );
            callbacks.current.restore(
              includes
                ? turns
                : [
                    { role: 'user', content: body.question },
                    { role: 'assistant', content: body.reply },
                    ...turns,
                  ],
            );
            acknowledge(receipt.id);
            return;
          } catch {
            controller.signal.throwIfAborted();
          }
        }
        setStatus('unavailable');
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable');
      }
    },
    [conversationId, surface, page, subjectId, acknowledge],
  );
  const recover = useCallback(
    (id?: string) => {
      const receipt = pending.current;
      if (!key || !receipt || (id && id !== receipt.id)) return Promise.resolve();
      if (active.current && !active.current.controller.signal.aborted) return active.current.done;
      const controller = new AbortController();
      // Register this poll before any GET or state change. Overlapping triggers join it.
      const done = Promise.resolve().then(() => poll(receipt, controller)).finally(() => {
        if (active.current?.controller === controller) active.current = null;
      });
      active.current = { controller, done };
      return done;
    },
    [key, poll],
  );
  useEffect(() => {
    setStatus(null);
    pending.current = key ? stored(key) : null;
    if (pending.current) void recover();
    return () => active.current?.controller.abort();
  }, [key, recover]);
  return { remember, acknowledge, recover, stopChecking, hasPending, status };
}
