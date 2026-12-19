'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export function JobApplyForm({ jobId, userId }: { jobId: string; userId: string }) {
  const router = useRouter();
  const [coverLetter, setCoverLetter] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    const supabase = createClient();
    const { data: existing } = await supabase
      .from('job_applications')
      .select('id')
      .eq('student_id', userId)
      .eq('job_posting_id', jobId)
      .limit(1);
    if (existing?.length) {
      setSaving(false);
      setMessage('You have already applied for this position.');
      router.refresh();
      return;
    }
    const { error: insertError } = await supabase.from('job_applications').insert({
      id: crypto.randomUUID(),
      job_posting_id: jobId,
      student_id: userId,
      user_id: userId,
      cover_letter: coverLetter.trim() || null,
      notes: notes.trim() || null,
      status: 'submitted',
    });
    setSaving(false);
    if (insertError) {
      setError('Your application could not be submitted. Please try again.');
      return;
    }
    setMessage('Application submitted. The employer can now review it in their portal.');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-bold text-slate-900">Apply for this position</h2>
      <label className="mt-4 block font-semibold text-slate-900">
        Cover letter
        <textarea
          value={coverLetter}
          onChange={(e) => setCoverLetter(e.target.value)}
          rows={5}
          maxLength={4000}
          className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"
          placeholder="Tell the employer why you are a fit for this role."
        />
      </label>
      <label className="mt-4 block font-semibold text-slate-900">
        Availability or notes
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          maxLength={2000}
          className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"
          placeholder="Start date, schedule, certifications, or anything the employer should know."
        />
      </label>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-3 text-sm text-brand-green-700">{message}</p>}
      <button
        type="submit"
        disabled={saving}
        className="mt-5 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60"
      >
        {saving ? 'Submitting…' : 'Submit Application'}
      </button>
    </form>
  );
}
