'use client';

import { useEffect, useRef, useState } from 'react';

type AgentId = 'paris' | 'ellie' | 'lizzy' | 'zora';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AgentDef {
  id: AgentId;
  name: string;
  job: string;
  placeholder: string;
}

const AGENTS: AgentDef[] = [
  {
    id: 'paris',
    name: 'PARIS',
    job: 'Builds and repairs your website, and coordinates the crew. Ask about your site, plan changes, and get unstuck.',
    placeholder: 'Ask PARIS about your website…',
  },
  {
    id: 'ellie',
    name: 'ELLIE',
    job: 'Curriculum. Directs the Course Builder, checks course content, and makes sure what you build teaches well.',
    placeholder: 'Ask ELLIE about a course you want to build…',
  },
  {
    id: 'lizzy',
    name: 'LIZZY',
    job: 'Logistics. Scheduling, coordination, and the day-to-day moving pieces behind your programs.',
    placeholder: 'Ask LIZZY to plan or schedule something…',
  },
  {
    id: 'zora',
    name: 'ZORA',
    job: 'Compliance. Checks your site and courses against the rules, and flags anything that needs correcting.',
    placeholder: 'Ask ZORA to check some wording…',
  },
];

function AgentChat({ websiteId, agent }: { websiteId: string; agent: AgentDef }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [greeting, setGreeting] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, sending]);

  async function loadHistory() {
    setLoadingHistory(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/tenant-sites/agent-chat?websiteId=${encodeURIComponent(websiteId)}&agent=${agent.id}`,
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not load this conversation.');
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
      setError(err instanceof Error ? err.message : 'Could not load this conversation.');
    } finally {
      setLoadingHistory(false);
    }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !loaded && !loadingHistory) void loadHistory();
  }

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    setMessages((current) => [...current, { role: 'user', content: text }]);
    setDraft('');
    try {
      const response = await fetch('/api/tenant-sites/agent-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ websiteId, agent: agent.id, message: text }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `${agent.name} could not answer just now.`);
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: String(body.message || '') },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : `${agent.name} could not answer just now.`);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col rounded-xl bg-slate-50 p-4">
      <p className="font-black text-slate-950">{agent.name}</p>
      <p className="mt-1 text-sm text-slate-600">{agent.job}</p>
      <button
        type="button"
        onClick={toggle}
        className="mt-3 self-start rounded-lg bg-slate-950 px-3 py-1.5 text-xs font-bold text-white"
      >
        {open ? `Close chat with ${agent.name}` : `Chat with ${agent.name}`}
      </button>

      {open ? (
        <div className="mt-4 flex flex-col rounded-xl border border-slate-200 bg-white">
          <div ref={scrollRef} className="max-h-96 space-y-3 overflow-y-auto p-4">
            {loadingHistory ? (
              <p className="text-sm text-slate-500">Loading your conversation…</p>
            ) : (
              <>
                {greeting ? (
                  <div className="max-w-[90%] rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-sm text-slate-800">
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
                {sending ? (
                  <p className="text-sm text-slate-500">{agent.name} is typing…</p>
                ) : null}
                {!messages.length && !sending ? (
                  <p className="text-sm text-slate-500">
                    No messages yet. Say hello, or ask {agent.name} your first question.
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
              placeholder={agent.placeholder}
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
      ) : null}
    </div>
  );
}

export function OwnerAgentChats({ websiteId }: { websiteId: string }) {
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      {AGENTS.map((agent) => (
        <AgentChat key={agent.id} websiteId={websiteId} agent={agent} />
      ))}
    </div>
  );
}
