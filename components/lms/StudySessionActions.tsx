'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Video, ExternalLink, Copy } from 'lucide-react';

export function ScheduleStudySession({ variant = 'primary' }: { variant?: 'primary' | 'sidebar' | 'empty' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [duration, setDuration] = useState(60);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function create(instant: boolean) {
    setSaving(true);
    setError(null);
    const res = await fetch('/api/learner/study-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim() || (instant ? 'Instant study session' : ''),
        scheduledAt: instant ? new Date().toISOString() : when ? new Date(when).toISOString() : '',
        durationMinutes: duration,
      }),
    });
    const data = await res.json().catch(() => null);
    setSaving(false);
    if (!res.ok || !data?.session) {
      setError(data?.error || 'The study session could not be created.');
      return;
    }
    if (instant && data.session.meeting_url) {
      router.push(data.session.meeting_url);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  if (variant === 'sidebar') {
    return (
      <div>
        <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 rounded-lg p-3 text-left hover:bg-slate-50">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-green-100">
            <Plus className="h-5 w-5 text-brand-green-600" />
          </div>
          <div>
            <div className="font-medium text-slate-900">New Meeting</div>
            <div className="text-sm text-slate-700">Schedule a study session</div>
          </div>
        </button>
        {open && <ScheduleForm {...{ title, setTitle, when, setWhen, duration, setDuration, error, saving, onSubmit: () => create(false) }} />}
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-4">
        <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-lg bg-white px-6 py-3 font-medium text-brand-green-700 hover:bg-brand-green-50">
          <Plus className="h-5 w-5" /> {variant === 'empty' ? 'Schedule Your First Meeting' : 'Schedule Meeting'}
        </button>
        {variant === 'primary' && (
          <button onClick={() => create(true)} disabled={saving} className="flex items-center gap-2 rounded-lg bg-white/20 px-6 py-3 font-medium text-white hover:bg-white/30 disabled:opacity-60">
            <Video className="h-5 w-5" /> Start Instant Meeting
          </button>
        )}
      </div>
      {error && !open && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {open && (
        <div className="mt-4 max-w-xl rounded-xl bg-white p-5 text-slate-900 shadow">
          <ScheduleForm {...{ title, setTitle, when, setWhen, duration, setDuration, error, saving, onSubmit: () => create(false) }} />
        </div>
      )}
    </div>
  );
}

function ScheduleForm(props: any) {
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => { e.preventDefault(); props.onSubmit(); }}
    >
      {props.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{props.error}</p>}
      <label className="block text-sm font-semibold">
        Title
        <input required value={props.title} onChange={(e) => props.setTitle(e.target.value)} placeholder="e.g. EPA 608 study group" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <label className="block text-sm font-semibold">
        Date and time
        <input required type="datetime-local" value={props.when} onChange={(e) => props.setWhen(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <label className="block text-sm font-semibold">
        Duration (minutes)
        <input required type="number" min={10} max={480} step={5} value={props.duration} onChange={(e) => props.setDuration(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <button type="submit" disabled={props.saving} className="rounded-lg bg-brand-green-600 px-4 py-2 font-semibold text-white hover:bg-brand-green-700 disabled:opacity-60">
        {props.saving ? 'Scheduling…' : 'Schedule Session'}
      </button>
    </form>
  );
}

export function JoinWithCode() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  async function join(e: React.FormEvent) {
    e.preventDefault();
    setJoining(true);
    setError(null);
    const res = await fetch('/api/learner/study-sessions/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: code.trim() }),
    });
    const data = await res.json().catch(() => null);
    setJoining(false);
    if (!res.ok || !data?.meetingUrl) {
      setError(data?.error || 'Unable to join that meeting.');
      return;
    }
    router.push(data.meetingUrl);
  }
  return (
    <div>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 rounded-lg p-3 text-left hover:bg-slate-50">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-blue-100">
          <ExternalLink className="h-5 w-5 text-brand-blue-600" />
        </div>
        <div>
          <div className="font-medium text-slate-900">Join with Code</div>
          <div className="text-sm text-slate-700">Enter the meeting code the host shared</div>
        </div>
      </button>
      {open && (
        <form onSubmit={join} className="space-y-2 p-3">
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Meeting code" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" disabled={joining} className="rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60">
            {joining ? 'Joining…' : 'Join Meeting'}
          </button>
        </form>
      )}
    </div>
  );
}

export function CopyMeetingCode({ sessionId }: { sessionId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        await navigator.clipboard.writeText(sessionId).catch(() => {});
        setCopied(true);
      }}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
    >
      <Copy className="h-4 w-4" /> {copied ? 'Code copied' : 'Copy meeting code'}
    </button>
  );
}
