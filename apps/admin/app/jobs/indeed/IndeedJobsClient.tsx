'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Briefcase, ExternalLink, Plus } from 'lucide-react';

export interface IndeedPosting {
  id: string;
  slug: string;
  title: string;
  company: string;
  location: string;
  pay: string | null;
  schedule: string | null;
  description: string;
  status: 'draft' | 'live' | 'closed';
  indeed_url: string | null;
  starts_on: string | null;
  created_at: string;
  updated_at: string;
}

interface Props {
  accountReady: boolean;
  accountEmail: string | null;
  postJobUrl: string;
  employerHomeUrl: string;
  initialPostings: IndeedPosting[];
  registerUnavailable: boolean;
}

const STATUS_STYLES: Record<IndeedPosting['status'], string> = {
  draft: 'bg-yellow-100 text-yellow-800',
  live: 'bg-green-100 text-green-800',
  closed: 'bg-slate-200 text-slate-700',
};

export default function IndeedJobsClient({
  accountReady,
  accountEmail,
  postJobUrl,
  employerHomeUrl,
  initialPostings,
  registerUnavailable,
}: Props) {
  const router = useRouter();
  const [postings, setPostings] = useState(initialPostings);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    title: '',
    company: '2Exclusive Platinum Cleaning',
    location: '',
    pay: '',
    schedule: '',
    description: '',
    startsOn: '',
  });

  async function patchPosting(id: string, body: Record<string, unknown>) {
    setBusyId(id);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/indeed/postings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...body }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(json.error || 'That update did not save. Please try again.');
        return;
      }
      setPostings((rows) => rows.map((row) => (row.id === id ? json.posting : row)));
    } finally {
      setBusyId(null);
    }
  }

  function markLive(posting: IndeedPosting) {
    const url = window.prompt(
      'Paste the live Indeed URL for this posting. It is only marked live with its real Indeed link:',
      posting.indeed_url ?? '',
    );
    if (!url) return;
    void patchPosting(posting.id, { status: 'live', indeedUrl: url.trim() });
  }

  async function createPosting(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch('/api/admin/indeed/postings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: form.title,
        company: form.company || undefined,
        location: form.location,
        pay: form.pay || undefined,
        schedule: form.schedule || undefined,
        description: form.description,
        startsOn: form.startsOn || undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(json.error || 'That posting did not save. Please check the fields and try again.');
      return;
    }
    setPostings((rows) => [json.posting, ...rows]);
    setShowForm(false);
    setForm({ title: '', company: '2Exclusive Platinum Cleaning', location: '', pay: '', schedule: '', description: '', startsOn: '' });
    router.refresh();
  }

  const inputClass =
    'w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-orange-500';

  return (
    <div className="space-y-8">
      {/* Employer account status */}
      <section className="rounded-xl border bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Briefcase className="h-5 w-5 text-brand-orange-600" /> Indeed employer account
            </h2>
            {accountReady ? (
              <p className="mt-1 text-sm text-slate-600">
                Configured for <span className="font-medium text-slate-900">{accountEmail}</span> —
                postings are created in this account and tracked below.
              </p>
            ) : (
              <p className="mt-1 max-w-xl text-sm text-slate-600">
                Not set up yet. Once the Indeed employer account exists, save its account email as{' '}
                <code className="rounded bg-slate-100 px-1">INDEED_EMPLOYER_EMAIL</code> in the
                Environment Manager and this panel will show the account as ready.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {accountReady ? (
              <>
                <a
                  href={postJobUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-orange-700"
                >
                  Post a job on Indeed <ExternalLink className="h-4 w-4" />
                </a>
                <a
                  href={employerHomeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Open employer dashboard <ExternalLink className="h-4 w-4" />
                </a>
              </>
            ) : (
              <Link
                href="/integrations/env-manager"
                className="inline-flex items-center gap-2 rounded-lg bg-brand-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-orange-700"
              >
                Open Environment Manager
              </Link>
            )}
          </div>
        </div>
      </section>

      {message && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{message}</p>
      )}

      {/* Postings register */}
      <section className="rounded-xl border bg-white shadow-sm">
        <div className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900">Tracked postings</h2>
          <button
            type="button"
            onClick={() => setShowForm((value) => !value)}
            className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-4 w-4" /> New posting record
          </button>
        </div>

        {showForm && (
          <form onSubmit={createPosting} className="grid gap-4 border-b px-6 py-5 md:grid-cols-2">
            <label className="text-sm text-slate-700">
              Job title
              <input required minLength={3} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
            </label>
            <label className="text-sm text-slate-700">
              Company
              <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className={inputClass} />
            </label>
            <label className="text-sm text-slate-700">
              Location
              <input required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} />
            </label>
            <label className="text-sm text-slate-700">
              Pay (as shown to applicants)
              <input value={form.pay} onChange={(e) => setForm({ ...form, pay: e.target.value })} placeholder="$25/hour" className={inputClass} />
            </label>
            <label className="text-sm text-slate-700">
              Schedule
              <input value={form.schedule} onChange={(e) => setForm({ ...form, schedule: e.target.value })} className={inputClass} />
            </label>
            <label className="text-sm text-slate-700">
              Start date
              <input type="date" value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} className={inputClass} />
            </label>
            <label className="text-sm text-slate-700 md:col-span-2">
              Description (the exact text to paste into Indeed)
              <textarea required minLength={20} rows={8} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} />
            </label>
            <div className="md:col-span-2">
              <button type="submit" className="rounded-lg bg-brand-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-orange-700">
                Save draft record
              </button>
              <span className="ml-3 text-xs text-slate-500">
                Saving a record does not post to Indeed — use “Post a job on Indeed” above, then mark the record live with its Indeed URL.
              </span>
            </div>
          </form>
        )}

        {registerUnavailable ? (
          <p className="px-6 py-8 text-sm text-slate-600">
            The postings register is not available yet — its database table is created by migration
            20261231053000, which applies with the next reviewed migration run. The employer account
            panel above works independently.
          </p>
        ) : postings.length === 0 ? (
          <p className="px-6 py-8 text-sm text-slate-600">No postings tracked yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Posting</th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Location</th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Pay</th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Status</th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {postings.map((posting) => (
                  <tr key={posting.id} className="hover:bg-slate-50">
                    <td className="px-6 py-4">
                      <p className="font-medium text-slate-900">{posting.title}</p>
                      <p className="text-sm text-slate-600">
                        {posting.company}
                        {posting.schedule ? ` • ${posting.schedule}` : ''}
                        {posting.starts_on ? ` • Starts ${posting.starts_on}` : ''}
                      </p>
                    </td>
                    <td className="px-6 py-4 text-slate-700">{posting.location}</td>
                    <td className="px-6 py-4 text-slate-700">{posting.pay ?? '—'}</td>
                    <td className="px-6 py-4">
                      <span className={`rounded-full px-2 py-1 text-xs font-medium ${STATUS_STYLES[posting.status]}`}>
                        {posting.status}
                      </span>
                      {posting.indeed_url && (
                        <a href={posting.indeed_url} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-brand-blue-700 hover:underline">
                          View on Indeed <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-2">
                        {posting.status !== 'live' && (
                          <button type="button" disabled={busyId === posting.id} onClick={() => markLive(posting)} className="rounded-lg border px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                            Mark live
                          </button>
                        )}
                        {posting.status !== 'closed' ? (
                          <button type="button" disabled={busyId === posting.id} onClick={() => void patchPosting(posting.id, { status: 'closed' })} className="rounded-lg border px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                            Close
                          </button>
                        ) : (
                          <button type="button" disabled={busyId === posting.id} onClick={() => void patchPosting(posting.id, { status: 'draft' })} className="rounded-lg border px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                            Reopen as draft
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
