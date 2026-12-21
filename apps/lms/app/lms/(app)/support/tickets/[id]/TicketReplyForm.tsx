'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export function TicketReplyForm({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); setError('Sign in again to reply.'); return; }
    const { error: insertError } = await supabase.from('support_ticket_replies').insert({
      ticket_id: ticketId,
      author_id: user.id,
      body: body.trim(),
    });
    setSaving(false);
    if (insertError) { setError('Your reply could not be saved. Please try again.'); return; }
    setBody('');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
      <label className="block font-semibold text-slate-900">
        Add a reply
        <textarea
          required
          rows={4}
          maxLength={8000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Add details, screenshots description, or follow-up questions…"
          className="mt-2 w-full rounded-lg border border-slate-300 px-4 py-3 font-normal"
        />
      </label>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={saving} className="mt-4 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60">
        {saving ? 'Sending…' : 'Send Reply'}
      </button>
    </form>
  );
}
