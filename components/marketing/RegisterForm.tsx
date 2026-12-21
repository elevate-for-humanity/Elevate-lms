'use client';

/**
 * Registration form for real events/webinars (shell audit M3).
 * Success is shown only after the registration endpoint confirms the row.
 */
import { useState } from 'react';

export function RegisterForm({
  endpoint,
  idField,
  id,
  label = 'Register free',
}: {
  endpoint: string;
  idField: string;
  id: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [idField]: id, name, email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Your registration was not saved. Please try again.');
        return;
      }
      setDone(`You're registered${data.when ? ` for ${data.when}` : ''}. A confirmation was sent to ${email}.`);
    } catch {
      setError('Your registration was not saved. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return <p role="status" className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-800">{done}</p>;
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700"
      >
        {label}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <input
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Your name"
        aria-label="Your name"
        className="w-full rounded-lg border border-slate-300 px-4 py-2.5"
      />
      <input
        required
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email address"
        aria-label="Email address"
        className="w-full rounded-lg border border-slate-300 px-4 py-2.5"
      />
      {error && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</p>}
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center gap-2 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60"
      >
        {submitting ? 'Registering…' : label}
      </button>
    </form>
  );
}
