'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  emptyWorkbookAnswers,
  validWorkbookSave,
  WORKBOOK_FIELDS,
  type WorkbookAnswers,
} from '@/lib/lms/workbook-validation';
import type { WorkbookResponse } from '@/lib/lms/digital-workbooks';

type Draft = { answers: WorkbookAnswers; reviewed: boolean };
type SaveResult = { saved: boolean; selfCheckSubmitted: boolean };

function writingAnswers(answers?: Record<string, string | undefined>): WorkbookAnswers {
  const writing = emptyWorkbookAnswers();
  for (const field of WORKBOOK_FIELDS) writing[field] = answers?.[field] ?? '';
  return writing;
}

export function useWorkbookSave(
  sectionId: string,
  initial?: WorkbookResponse,
  readOnly = false,
  ownerId = '',
) {
  const [draft, setDraft] = useState<Draft>(() => ({
    answers: writingAnswers(initial?.answers),
    reviewed: initial?.reviewed ?? false,
  }));
  const [status, setStatus] = useState(initial ? 'Saved to your account' : 'Ready to write');
  const [error, setError] = useState(false);
  const current = useRef(draft);
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const version = useRef(initial?.version ?? 0);
  const running = useRef<Promise<SaveResult> | null>(null);
  const conflict = useRef(false);
  const [recoveryText, setRecoveryText] = useState('');
  const recoveryKey = `workbook-unsaved:${ownerId}:${sectionId}`;
  const preserve = useCallback(() => {
    if (readOnly || !ownerId) return;
    try {
      sessionStorage.setItem(
        recoveryKey,
        JSON.stringify({
          ...current.current,
          expectedVersion: version.current,
        }),
      );
    } catch {
      /* Saving to the account still works when browser storage is unavailable. */
    }
  }, [readOnly, ownerId, recoveryKey]);
  useEffect(() => {
    if (readOnly || !ownerId) return;
    try {
      const raw = sessionStorage.getItem(recoveryKey);
      if (!raw) return;
      const cached: unknown = JSON.parse(raw);
      if (!validWorkbookSave(cached)) return;
      const answers = writingAnswers(cached.answers);
      const saved = {
        answers: writingAnswers(initial?.answers),
        reviewed: initial?.reviewed ?? false,
      };
      if (
        JSON.stringify(answers) === JSON.stringify(saved.answers) &&
        cached.reviewed === saved.reviewed
      ) {
        sessionStorage.removeItem(recoveryKey);
        return;
      }
      // A reload after a timeout may find a newer server version. Never overwrite it.
      if (cached.expectedVersion !== version.current) {
        setRecoveryText(
          Object.entries(answers)
            .map(([field, value]) => `${field}:\n${value}`)
            .join('\n\n'),
        );
        setStatus(
          'An unsaved browser copy is available below. Your account has a different version; compare and copy the answers you want to keep.',
        );
        setError(true);
        return;
      }
      const recovered = { answers, reviewed: cached.reviewed };
      current.current = recovered;
      revision.current += 1;
      setDraft(recovered);
      setStatus('Recovered unsaved answers from this browser. Saving to your account…');
    } catch {
      /* Malformed or unavailable recovery storage must not replace account data. */
    }
    // The editor is keyed by account and section; do not rehydrate over active typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryKey, readOnly, ownerId]);
  const persist = useCallback((selfCheck?: string): Promise<SaveResult> => {
    if (running.current) return running.current;
    if (readOnly || (selfCheck === undefined && savedRevision.current === revision.current))
      return Promise.resolve({ saved: true, selfCheckSubmitted: false });
    if (conflict.current) return Promise.resolve({ saved: false, selfCheckSubmitted: false });
    setStatus('Saving…');
    setError(false);
    running.current = Promise.resolve().then(async () => {
      let pendingSelfCheck = selfCheck;
      let selfCheckSubmitted = false;
      try {
        while (pendingSelfCheck !== undefined || savedRevision.current < revision.current) {
          const sentRevision = revision.current;
          const sent = current.current;
          const answers = pendingSelfCheck === undefined
            ? sent.answers
            : { ...sent.answers, selfCheck: pendingSelfCheck };
          const response = await fetch(`/api/workbooks/sections/${sectionId}`, {
            method: 'POST',
            credentials: 'same-origin',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', 'x-workbook-owner': ownerId },
            body: JSON.stringify({ answers, reviewed: sent.reviewed, expectedVersion: version.current }),
            signal: AbortSignal.timeout(15000),
          });
          const body = await response.json();
          if (!response.ok) {
            if (response.status === 409 && body.code !== 'WORKBOOK_REVIEW_PREREQUISITE')
              conflict.current = true;
            throw new Error(
              body.error ||
                'Save failed. Your changes are still on this page. Retry before leaving.',
            );
          }
          if (!Number.isSafeInteger(body.version) || body.version <= version.current ||
              body.section_id !== sectionId)
            throw new Error('Save was not confirmed. Please retry.');
          version.current = body.version;
          savedRevision.current = sentRevision;
          if (pendingSelfCheck !== undefined) {
            selfCheckSubmitted = true;
            pendingSelfCheck = undefined;
          }
          if (savedRevision.current < revision.current) preserve();
        }
        if (ownerId) {
          try {
            sessionStorage.removeItem(recoveryKey);
          } catch {
            /* Optional recovery copy. */
          }
        }
        setStatus('Saved to your account');
        return { saved: true, selfCheckSubmitted };
      } catch (cause) {
        if (savedRevision.current < revision.current) preserve();
        setError(true);
        setStatus(
          cause instanceof Error ? cause.message : 'Save failed. Please retry before leaving.',
        );
        return { saved: false, selfCheckSubmitted };
      } finally {
        running.current = null;
      }
    });
    return running.current;
  }, [sectionId, readOnly, ownerId, preserve, recoveryKey]);
  const save = useCallback(async () => (await persist()).saved, [persist]);
  const submitSelfCheck = useCallback(async (answer: string) => {
    // An automatic save may already own the current row version. Wait for it
    // before attempting the explicit submission through the same writer.
    if (running.current && !(await running.current).saved) return false;
    return (await persist(answer)).selfCheckSubmitted;
  }, [persist]);
  const edit = useCallback(
    (next: Draft) => {
      if (readOnly) return;
      current.current = next;
      revision.current += 1;
      preserve();
      setDraft(next);
      if (!conflict.current) setStatus('Unsaved changes');
      setError(conflict.current);
    },
    [readOnly, preserve],
  );
  useEffect(() => {
    if (revision.current === savedRevision.current) return;
    const timer = setTimeout(() => {
      void save();
    }, 1000);
    return () => clearTimeout(timer);
  }, [draft, save]);
  useEffect(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (revision.current > savedRevision.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const flush = () => {
      void save();
    };
    window.addEventListener('beforeunload', leaving);
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', flush);
    return () => {
      window.removeEventListener('beforeunload', leaving);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', flush);
      // A dashboard link can unmount this editor before the debounce expires.
      // Keep the final request alive across that navigation as well.
      void save();
    };
  }, [save]);
  return { draft, edit, save, submitSelfCheck, status, error, recoveryText };
}
