'use client';

import React, { useRef, useState } from 'react';

/**
 * Student-side Ellie chat.
 *
 * Talks to POST /api/learner/ellie, which routes to Ellie's governed
 * executor scoped to the signed-in student's own records. Actions that
 * need staff approval (exam scheduling, certificates) are staged for
 * approval — Ellie says so in the reply and returns a pendingActionId.
 */

type Msg = {
  role: 'student' | 'assistant';
  content: string;
  pendingActionId?: string | null;
};

export function StudentEllieChat() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const sessionRef = useRef(`learner-${Math.random().toString(36).slice(2, 10)}`);

  async function send() {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setInput('');
    setMessages((m) => [...m, { role: 'student', content: text }]);

    try {
      const res = await fetch('/api/learner/ellie', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, sessionId: sessionRef.current }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setMessages((m) => [
          ...m,
          {
            role: 'assistant',
            content:
              "I couldn't respond right now. Please try again, or contact your program coordinator if it's urgent.",
          },
        ]);
        return;
      }
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          content: data.reply ?? 'Okay.',
          pendingActionId: data.pendingActionId ?? null,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
      <div className="p-4 border-b border-zinc-100">
        <div className="font-bold text-zinc-900">Ellie — Student Support</div>
        <div className="text-xs text-zinc-500">
          Ask Ellie about your own enrollment, progress, certificates, and exams. Requests that
          need staff approval — like scheduling an exam or issuing a certificate — are sent to the
          team for approval, never completed automatically.
        </div>
      </div>

      <div className="p-4 h-[320px] overflow-auto space-y-3">
        {messages.length === 0 && (
          <div className="text-sm text-zinc-600">
            Try: &ldquo;How is my progress?&rdquo; or &ldquo;Schedule my EPA 608 exam on
            2026-12-20&rdquo;.
          </div>
        )}
        {messages.map((m, idx) => (
          <div key={idx} className={m.role === 'student' ? 'flex justify-end' : 'flex justify-start'}>
            <div
              className={
                m.role === 'student'
                  ? 'max-w-[80%] rounded-2xl bg-zinc-900 text-white px-4 py-2 text-sm'
                  : 'max-w-[80%] rounded-2xl bg-zinc-100 text-zinc-900 px-4 py-2 text-sm'
              }
            >
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.pendingActionId && (
                <p className="mt-2 text-xs font-semibold text-emerald-700">
                  Staged for staff approval — request #{m.pendingActionId.slice(0, 8)}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-zinc-100 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void send();
          }}
          placeholder="Ask Ellie about your program…"
          aria-label="Message Ellie"
          className="flex-1 rounded-xl border border-zinc-200 px-3 py-2 text-sm"
        />
        <button
          onClick={() => void send()}
          disabled={sending || !input.trim()}
          className="rounded-xl bg-zinc-900 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
    </div>
  );
}
