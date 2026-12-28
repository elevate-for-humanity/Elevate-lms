'use client';

import { useEffect, useRef, useState } from 'react';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export function OwnerTeamChat({ websiteId }: { websiteId: string }) {
  const [loaded, setLoaded] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [greeting, setGreeting] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          `/api/tenant-sites/team-chat?websiteId=${encodeURIComponent(websiteId)}`,
        );
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Could not load your crew chat.');
        if (cancelled) return;
        setMessages(
          Array.isArray(body.messages)
            ? body.messages.map((m: any) => ({
                role: m.role === 'assistant' ? 'assistant' : 'user',
                content: String(m.content || ''),
              }))
            : [],
        );
        setGreeting(typeof body.greeting === 'string' ? body.greeting : null);
        setLoaded(true);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load your crew chat.');
        }
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [websiteId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    setMessages((current) => [...current, { role: 'user', content: text }]);
    setDraft('');
    try {
      const response = await fetch('/api/tenant-sites/team-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ websiteId, message: text }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Your crew could not answer just now.');
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: String(body.message || '') },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your crew could not answer just now.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col rounded-xl border border-slate-200 bg-white">
      <div ref={scrollRef} className="max-h-[28rem] space-y-3 overflow-y-auto p-4">
        {loadingHistory ? (
          <p className="text-sm text-slate-500">Loading your conversation with the crew…</p>
        ) : (
          <>
            {greeting ? (
              <div className="max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-sm text-slate-800">
                {greeting}
              </div>
            ) : null}
            {messages.map((message, index) => (
              <div
                key={index}
                className={
                  message.role === 'user'
                    ? 'ml-auto max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-950 px-3 py-2 text-sm text-white'
                    : 'max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-sm text-slate-800'
                }
              >
                {message.content}
              </div>
            ))}
            {sending ? <p className="text-sm text-slate-500">Your crew is working on it…</p> : null}
            {loaded && !messages.length && !sending ? (
              <p className="text-sm text-slate-500">
                No messages yet. Ask the crew your first question — a course idea, a schedule, a page
                change, or wording you want checked.
              </p>
            ) : null}
          </>
        )}
      </div>
      {error ? (
        <p className="border-t border-slate-100 px-4 py-2 text-xs font-semibold text-red-700">{error}</p>
      ) : null}
      <div className="flex items-end gap-2 border-t border-slate-100 p-3">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={2}
          maxLength={2000}
          placeholder="Ask your crew — PARIS, ELLIE, LIZZY and ZORA answer together…"
          className="w-full resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-950"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || !draft.trim()}
          className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </div>
  );
}
