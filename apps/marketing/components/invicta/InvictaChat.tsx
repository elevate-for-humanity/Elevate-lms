'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { INVICTA_CREDIT_COSTS } from '@/lib/invicta/credit-policy';
import { InvictaReplayView } from './InvictaReplayView';
import {
  INVICTA_INTENSITIES,
  INVICTA_MODELS,
  invictaCreditRate,
  type InvictaIntensity,
  type InvictaModelId,
} from '@/lib/invicta/model-catalog';

/**
 * Invicta — Chat, the app's home (chatgpt-layout-study-20261226.md).
 *
 * A blank first screen: one greeting, three starter rows, and the
 * composer. Messages are plain full-width text — no bubbles — with a
 * small crew label over each studio reply and a compact build-status
 * line under replies that carry a job. Timestamps appear on tap. The
 * composer is one floating rounded bar: a + sheet for job tools, a
 * model/intensity label that opens a bottom sheet (cost shown before
 * sending), and a circular send. Plain chat is free; job directives
 * are metered — the placeholder says so, once.
 *
 * Plain chat streams (gap build-out, Dec 27, 2026): replies arrive
 * as SSE deltas in a provisional message and the thread reloads from
 * the server record when the stream closes; the composer attaches
 * files/images in plain mode (uploaded, described/extracted and
 * moderated by the attachments route before the send).
 */

type ChatMessage = {
  id: string;
  role: 'customer' | 'studio';
  body: string;
  run_id: string | null;
  /** Per-turn serving record recorded by the chat route (mode,
   * provider, model, tier, search) — shown under studio replies so
   * the customer can see which model actually answered. */
  meta?: {
    mode?: string;
    provider?: string;
    model?: string;
    tier?: string;
    searchUsed?: boolean;
    /** Files/images the customer attached to this message (recorded
     * by the chat route from the attachments route's ids). */
    attachments?: Array<{ id: string; name: string; kind: string; mimeType: string }>;
  } | null;
  created_at: string;
};

/** Customer-facing label for the model that served a studio reply. */
function servedByLabel(message: ChatMessage): string | null {
  const meta = message.meta;
  if (!meta?.model) return null;
  if (meta.model === 'deterministic-fallback') return 'Answered by the built-in fallback';
  const named = INVICTA_MODELS.find((model) => model.modelName === meta.model);
  const label = named?.name ?? meta.model;
  const viaSearch = meta.searchUsed ? ' · with web search' : '';
  return `Answered by ${label}${viaSearch}`;
}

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
  runId?: string | null;
};

const POLL_INTERVAL_MS = 8000;
const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);

const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;
const STUDIO_JOB_COST = CREDIT_COSTS.studio_job;
const BROWSER_JOB_COST = CREDIT_COSTS.browser_job;

const STARTERS: Array<{ label: string; body: string }> = [
  { label: 'Build me a one-page website', body: 'Build me a one-page website' },
  { label: 'Plan my course', body: 'Plan my course' },
  { label: 'Find grants for my business', body: 'Find grants for my business' },
];

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function InvictaChat({
  onOpenStudio,
  onOpenUsage,
}: {
  onOpenStudio: (runId: string) => void;
  onOpenUsage: () => void;
}) {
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
  const [modelId, setModelId] = useState<InvictaModelId>('elevate');
  const [intensity, setIntensity] = useState<InvictaIntensity>('standard');
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [tappedIds, setTappedIds] = useState<Set<string>>(new Set());
  const [replayIds, setReplayIds] = useState<Set<string>>(new Set());
  const toggleReplay = (runId: string) =>
    setReplayIds((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ id: string; name: string; kind: string }>
  >([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sendError, setSendError] = useState<JobError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(0);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const pickerTouchedRef = useRef(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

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
      const [spacesRes, goalsRes, accountRes] = await Promise.all([
        fetch('/api/apps/invicta/spaces', { cache: 'no-store' }),
        fetch('/api/apps/invicta/goals', { cache: 'no-store' }),
        fetch('/api/apps/invicta/account', { cache: 'no-store' }),
      ]);
      if (spacesRes.ok) {
        const data = (await spacesRes.json()) as { spaces?: SpaceOption[] };
        setSpaces(data.spaces ?? []);
      }
      if (goalsRes.ok) {
        const data = (await goalsRes.json()) as { goals?: GoalOption[] };
        setGoals((data.goals ?? []).filter((goal) => goal.status === 'active'));
      }
      if (accountRes.ok) {
        const data = (await accountRes.json()) as {
          creditBalance?: number | null;
          preferences?: { defaultModel: InvictaModelId; defaultIntensity: InvictaIntensity } | null;
        };
        if (typeof data.creditBalance === 'number') setCreditBalance(data.creditBalance);
        if (data.preferences && !pickerTouchedRef.current) {
          setModelId(data.preferences.defaultModel);
          setIntensity(data.preferences.defaultIntensity);
        }
      }
    } catch {
      // Selects and defaults are optional context; the composer works without them.
    }
  }, []);

  useEffect(() => {
    void loadChat();
    void loadOptions();
    pollRef.current = setInterval(() => {
      // While a send is streaming, the poll must not clobber the
      // provisional reply being written into the thread.
      if (!sendingRef.current) void loadChat();
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadChat, loadOptions]);

  const draftHandledRef = useRef(false);
  useEffect(() => {
    if (draftHandledRef.current || !loaded || messages.length > 0) return;
    draftHandledRef.current = true;
    let draft: string | null = null;
    try {
      draft = window.localStorage.getItem('invicta.promptDraft');
      if (draft) window.localStorage.removeItem('invicta.promptDraft');
    } catch {
      draft = null;
    }
    if (!draft) {
      draft = new URLSearchParams(window.location.search).get('prompt');
    }
    if (draft && draft.trim()) {
      void (async () => {
        try {
          const res = await fetch('/api/apps/invicta/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: draft }),
          });
          const data = (await res.json().catch(() => null)) as {
            message?: ChatMessage;
            reply?: ChatMessage;
          } | null;
          if (res.ok && data?.message) {
            setMessages(data.reply ? [data.message, data.reply] : [data.message]);
          }
        } catch {
          // A failed restore leaves the thread empty; the draft is not retried silently.
        }
      })();
    }
  }, [loaded, messages.length]);

  useEffect(() => {
    if (loaded && messages.length > prevCountRef.current) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    prevCountRef.current = messages.length;
  }, [messages, loaded]);

  const jobCost = invictaCreditRate(modelId, intensity, kind);
  const modelName = INVICTA_MODELS.find((model) => model.id === modelId)?.name ?? 'Elevate Engine';
  const intensityName = INVICTA_INTENSITIES.find((level) => level.id === intensity)?.name ?? 'Standard';

  function toggleTimestamp(id: string) {
    setTappedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function applyStarter(starter: (typeof STARTERS)[number]) {
    setBody(starter.body);
    setDirect(true);
    bodyRef.current?.focus();
  }

  function speakJob() {
    setToolsOpen(false);
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: unknown;
    };
    const Ctor = w.SpeechRecognition ?? (w.webkitSpeechRecognition as typeof w.SpeechRecognition);
    if (!Ctor) return;
    if (dictating) {
      recognitionRef.current?.stop();
      setDictating(false);
      return;
    }
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript ?? '';
      if (text) setBody((current) => (current ? `${current} ${text}` : text));
    };
    recognition.onend = () => setDictating(false);
    recognitionRef.current = recognition;
    setDictating(true);
    recognition.start();
  }
  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  async function uploadAttachment(file: File) {
    setUploading(true);
    setSendError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/apps/invicta/chat/attachments', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.attachment?.id) {
        setSendError({
          error: typeof data?.error === 'string' ? data.error : 'That file could not be attached.',
        });
        return;
      }
      setPendingAttachments((current) => [
        ...current,
        {
          id: data.attachment.id as string,
          name: data.attachment.name as string,
          kind: data.attachment.kind as string,
        },
      ]);
    } catch {
      setSendError({ error: 'That file could not be attached. Check your connection and try again.' });
    } finally {
      setUploading(false);
    }
  }

  async function removeAttachment(id: string) {
    setPendingAttachments((current) => current.filter((entry) => entry.id !== id));
    await fetch(`/api/apps/invicta/chat/attachments?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }).catch(() => undefined);
  }

  /**
   * Plain chat, streamed (gap build-out): the reply arrives as SSE
   * deltas written into a provisional studio message; when the
   * stream closes, the thread reloads from the server record — the
   * record, not the stream, is the source of truth.
   */
  async function sendPlainMessageStreaming(trimmed: string) {
    const provisionalId = `pending-${crypto.randomUUID()}`;
    const attachmentIds = pendingAttachments.map((entry) => entry.id);
    setMessages((current) => [
      ...current,
      {
        id: provisionalId,
        role: 'studio',
        body: '',
        run_id: null,
        meta: null,
        created_at: new Date().toISOString(),
      },
    ]);
    try {
      const res = await fetch('/api/apps/invicta/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          body: trimmed,
          direct: false,
          model: modelId,
          stream: true,
          ...(attachmentIds.length ? { attachmentIds } : {}),
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        setMessages((current) => current.filter((entry) => entry.id !== provisionalId));
        setSendError({
          error: typeof data?.error === 'string' ? data.error : 'Your message could not be sent.',
        });
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError: string | null = null;
      const handleEvent = (raw: string) => {
        if (!raw.startsWith('data: ')) return;
        let event: { type?: string; text?: string; error?: string } | null = null;
        try {
          event = JSON.parse(raw.slice(6)) as typeof event;
        } catch {
          return;
        }
        if (event?.type === 'delta' && typeof event.text === 'string') {
          const delta = event.text;
          setMessages((current) =>
            current.map((entry) =>
              entry.id === provisionalId ? { ...entry, body: entry.body + delta } : entry,
            ),
          );
        } else if (event?.type === 'error') {
          streamError = typeof event.error === 'string' ? event.error : 'The reply could not be completed.';
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
          handleEvent(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) handleEvent(buffer);
      if (streamError) setSendError({ error: streamError });
      setBody('');
      setPendingAttachments([]);
      await loadChat();
      void loadOptions();
    } catch {
      setMessages((current) => current.filter((entry) => entry.id !== provisionalId));
      setSendError({ error: 'Your message could not be sent. Check your connection and try again.' });
    }
  }

  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    sendingRef.current = true;
    setSendError(null);
    setNotice(null);
    try {
      if (!direct) {
        await sendPlainMessageStreaming(trimmed);
        return;
      }
      const res = await fetch('/api/apps/invicta/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          body: trimmed,
          direct,
          ...(direct
            ? {
                kind,
                model: modelId,
                intensity,
                ...(kind === 'browser' && targetContext.trim()
                  ? { targetContext: targetContext.trim() }
                  : {}),
                ...(spaceId ? { spaceId } : {}),
                ...(goalId ? { goalId } : {}),
              }
            : { model: modelId }),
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
      void loadOptions();
    } catch {
      setSendError({ error: 'Your message could not be sent. Check your connection and try again.' });
    } finally {
      setSending(false);
      sendingRef.current = false;
    }
  }

  const sheetButton =
    'flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-[15px] font-medium text-neutral-900 transition hover:bg-neutral-50 disabled:opacity-50';

  return (
    <div className="flex flex-col">
      {loadError && (
        <p role="alert" className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="text-sm text-neutral-600">Loading your conversation…</p>
      ) : messages.length === 0 ? (
        <div className="py-10 sm:py-14">
          <p className="text-center text-2xl font-bold text-neutral-900">What should the crew take on?</p>
          <div className="mx-auto mt-8 max-w-md divide-y divide-neutral-100">
            {STARTERS.map((starter) => (
              <button
                key={starter.label}
                type="button"
                onClick={() => applyStarter(starter)}
                className="flex w-full items-center justify-between gap-3 py-3.5 text-left text-[15px] font-medium text-neutral-800 transition hover:text-neutral-950"
              >
                {starter.label}
                <span className="text-neutral-300" aria-hidden>
                  →
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {messages.map((message) => {
            const job = message.run_id ? jobs[message.run_id] : undefined;
            const isCustomer = message.role === 'customer';
            const showTime = tappedIds.has(message.id);
            return (
              <div key={message.id}>
                {!isCustomer && (
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-amber-700">PARIS</p>
                )}
                <button
                  type="button"
                  onClick={() => toggleTimestamp(message.id)}
                  className={`block w-full text-[15px] leading-relaxed text-neutral-900 ${
                    isCustomer ? 'text-right font-medium' : 'text-left'
                  }`}
                  aria-label={showTime ? 'Hide time' : 'Show time'}
                >
                  <span className="whitespace-pre-wrap">
                    {message.body || (message.id.startsWith('pending-') ? 'Writing…' : '')}
                  </span>
                </button>
                {message.meta?.attachments && message.meta.attachments.length > 0 && (
                  <div className={`mt-1 flex flex-wrap gap-1.5 ${isCustomer ? 'justify-end' : ''}`}>
                    {message.meta.attachments.map((attachment) => (
                      <span
                        key={attachment.id}
                        className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700"
                      >
                        {attachment.kind === 'image' ? 'Image' : 'File'} · {attachment.name}
                      </span>
                    ))}
                  </div>
                )}
                {showTime && <p className="mt-0.5 text-xs text-neutral-400">{formatDate(message.created_at)}</p>}
                {!isCustomer && servedByLabel(message) && (
                  <p className="mt-0.5 text-xs text-neutral-400">{servedByLabel(message)}</p>
                )}
                {job && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        job.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-900'
                          : job.status === 'failed' || job.status === 'canceled'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {job.status}
                    </span>
                    <span>
                      {job.kind === 'browser' ? 'The Browser' : 'Build'} · {job.steps.completed}/{job.steps.total}{' '}
                      steps
                      {TERMINAL_JOB_STATUSES.has(job.status) && job.completed_at
                        ? ` · finished ${formatDate(job.completed_at)}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenStudio(job.id)}
                      className="font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-2"
                    >
                      Open in Studio
                    </button>
                    {job.kind === 'studio' && (
                      <button
                        type="button"
                        onClick={() => toggleReplay(job.id)}
                        className="font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-2"
                      >
                        {replayIds.has(job.id) ? 'Hide the build' : 'Watch it build'}
                      </button>
                    )}
                    {job.preview_url && (
                      <a
                        href={job.preview_url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-2"
                      >
                        Open your page
                      </a>
                    )}
                  </div>
                )}
                {job && job.kind === 'studio' && replayIds.has(job.id) && (
                  <div className="mt-3">
                    <InvictaReplayView runId={job.id} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div ref={endRef} />

      {/* One floating composer. */}
      <form
        onSubmit={sendMessage}
        className="sticky bottom-4 z-20 mt-6 rounded-3xl border border-neutral-200 bg-white p-2.5 shadow-[0_10px_36px_rgba(0,0,0,0.10)]"
      >
        <label htmlFor="invicta-chat-body" className="sr-only">
          Message
        </label>
        <textarea
          id="invicta-chat-body"
          ref={bodyRef}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          rows={2}
          maxLength={4000}
          placeholder="Describe the job — plain chat is free, job directives cost credits"
          className="w-full resize-none rounded-2xl px-3 py-1.5 text-base text-neutral-900 placeholder:text-neutral-400 focus:outline-none"
        />

        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1 pt-1">
            {pendingAttachments.map((entry) => (
              <span
                key={entry.id}
                className="flex items-center gap-1.5 rounded-full bg-neutral-100 py-1 pl-2.5 pr-1.5 text-xs font-medium text-neutral-700"
              >
                {entry.kind === 'image' ? 'Image' : 'File'} · {entry.name}
                <button
                  type="button"
                  onClick={() => void removeAttachment(entry.id)}
                  aria-label={`Remove ${entry.name}`}
                  className="flex h-4 w-4 items-center justify-center rounded-full text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-900"
                >
                  ×
                </button>
              </span>
            ))}
            {direct && (
              <span className="text-xs text-neutral-500">
                Attachments send with plain chat — turn the job tools off to send them with this message.
              </span>
            )}
          </div>
        )}
        {uploading && <p className="px-3 pb-1 text-xs text-neutral-500">Attaching…</p>}

        <div className="flex items-center gap-1.5 px-1 pb-0.5">
          <button
            type="button"
            onClick={() => setToolsOpen(true)}
            aria-label="Job tools"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none transition ${
              direct ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            +
          </button>
          {!direct && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              aria-label="Attach a file or image"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-600 transition hover:bg-neutral-100 disabled:opacity-40"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,.md,.csv,.json,.log,text/plain,text/markdown,text/csv,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void uploadAttachment(file);
            }}
          />
          <button
            type="button"
            onClick={() => setModelOpen(true)}
            className="min-w-0 truncate rounded-full px-2.5 py-1.5 text-xs font-semibold text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-900"
          >
            {modelName} · {intensityName}
            {direct ? ` · ${jobCost} credits` : ''}
          </button>
          <span className="flex-1" />
          <button
            type="submit"
            disabled={sending || !body.trim()}
            aria-label={direct ? 'Send and start job' : 'Send message'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-white transition disabled:opacity-40"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 19V5" />
              <path d="m5 12 7-7 7 7" />
            </svg>
          </button>
        </div>

        {direct && (
          <div className="mt-2 space-y-3 border-t border-neutral-100 px-2 pb-1 pt-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-neutral-900">
                Job directive — {intensityName} · {jobCost} credits
              </p>
              <button
                type="button"
                onClick={() => setOptionsOpen(!optionsOpen)}
                className="text-xs font-semibold text-neutral-600 underline"
              >
                {optionsOpen ? 'Hide options' : 'Job options'}
              </button>
            </div>
            {optionsOpen && (
              <div className="space-y-3">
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
                        Code work — {STUDIO_JOB_COST} credits on the standard profile. If it needs your connected workspace, it asks at that point and waits free of charge.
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
                        The Browser
                      </span>
                      <span className="mt-1 text-xs text-neutral-600">
                        A task in a browser session — {BROWSER_JOB_COST} credits on the standard profile.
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
          </div>
        )}

        {sendError && (
          <p
            role={sendError.waiting ? 'status' : 'alert'}
            className={`mx-1 mb-1 mt-2 rounded-lg px-3 py-2 text-sm ${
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
          <p role="status" className="mx-1 mb-1 mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {notice}
          </p>
        )}
      </form>

      {typeof creditBalance === 'number' && creditBalance > 0 && (
        <p className="mt-3 text-center text-xs text-neutral-500">
          {creditBalance} credit{creditBalance === 1 ? '' : 's'} left · longer jobs cost more
        </p>
      )}
      {creditBalance === 0 && (
        <p className="mt-3 text-center text-sm text-neutral-500">
          Out of credits —{' '}
          <a href="/store/apps/invicta" className="font-semibold text-neutral-800 underline">
            Add credits
          </a>{' '}
          or{' '}
          <button type="button" onClick={onOpenUsage} className="font-semibold text-neutral-800 underline">
            view plans
          </button>
        </p>
      )}

      {/* + sheet */}
      {toolsOpen && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Job tools">
          <button type="button" aria-label="Close" onClick={() => setToolsOpen(false)} className="absolute inset-0 h-full w-full cursor-default bg-neutral-900/40" />
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white pb-6 pt-2 shadow-xl">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-neutral-200" />
            <button
              type="button"
              className={sheetButton}
              onClick={() => {
                setDirect(!direct);
                setToolsOpen(false);
                if (!direct) setOptionsOpen(true);
              }}
            >
              <span>Direct this as a job (metered)</span>
              <span className={`text-sm font-semibold ${direct ? 'text-emerald-700' : 'text-neutral-400'}`}>
                {direct ? 'On' : 'Off'}
              </span>
            </button>
            <button
              type="button"
              className={sheetButton}
              onClick={() => {
                setDirect(true);
                setOptionsOpen(true);
                setToolsOpen(false);
              }}
            >
              <span>Add to a Space</span>
              <span className="text-neutral-300" aria-hidden>
                →
              </span>
            </button>
            <button type="button" className={sheetButton} onClick={speakJob} disabled={!speechSupported}>
              <span>Speak your job</span>
              <span className="text-sm font-semibold text-neutral-400">
                {!speechSupported ? 'Not on this device' : dictating ? 'Listening…' : ''}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Model / intensity bottom sheet */}
      {modelOpen && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Model and intensity">
          <button type="button" aria-label="Close" onClick={() => setModelOpen(false)} className="absolute inset-0 h-full w-full cursor-default bg-neutral-900/40" />
          <div className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-3xl bg-white pb-6 pt-2 shadow-xl">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-neutral-200" />
            <p className="px-5 pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">Engine</p>
            {INVICTA_MODELS.map((model) => (
              <button
                key={model.id}
                type="button"
                className={sheetButton}
                onClick={() => {
                  pickerTouchedRef.current = true;
                  setModelId(model.id);
                }}
              >
                <span>
                  {model.name}
                  <span className="block text-xs font-normal text-neutral-500">{model.blurb}</span>
                </span>
                {modelId === model.id && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-label="Selected" />}
              </button>
            ))}
            <p className="px-5 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-400">Intensity</p>
            {INVICTA_INTENSITIES.map((level) => (
              <button
                key={level.id}
                type="button"
                className={sheetButton}
                onClick={() => {
                  pickerTouchedRef.current = true;
                  setIntensity(level.id);
                }}
              >
                <span>
                  {level.name} · {invictaCreditRate(modelId, level.id, kind)} credits
                  <span className="block text-xs font-normal text-neutral-500">{level.blurb}</span>
                </span>
                {intensity === level.id && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-label="Selected" />}
              </button>
            ))}
            <p className="px-5 pt-3 text-sm text-neutral-600">
              {direct
                ? `This job: ${intensityName} · ${jobCost} credits — shown before you send.`
                : 'Pick an engine and intensity for your next job directive. Plain chat stays free.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
