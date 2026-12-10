'use client';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';

function DocumentUploadForm() {
  const requirement = useSearchParams().get('requirement') || '';
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    form.set('requirement_id', requirement);
    try {
      const response = await fetch('/api/learner/documents', { method: 'POST', body: form });
      if (response.redirected || response.status === 401) {
        setError('Your session expired. Sign in again before uploading your document.');
        return;
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success !== true) {
        setError(body.error || 'Upload could not be confirmed. Please try again.');
        return;
      }
      router.push('/lms/documents');
      router.refresh();
    } catch {
      setError('Upload could not finish. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!requirement)
    return (
      <div
        role="alert"
        className="mx-auto max-w-xl rounded-2xl border border-red-300 bg-red-50 p-6"
      >
        <h1 className="text-xl font-black">No document requirement selected</h1>
        <Link href="/lms/documents" className="mt-4 inline-flex font-black text-blue-800 underline">
          Return to documents
        </Link>
      </div>
    );
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-3xl font-black">Upload Required Document</h1>
      <p className="mt-2 text-slate-700">
        PDF, JPG, PNG, or WebP · maximum 10 MB. Your document is saved and approved as soon as the
        upload finishes — you will see it on your documents page right away.
      </p>
      <form onSubmit={submit} className="mt-6 space-y-5 rounded-2xl border bg-white p-6">
        <input
          required
          name="file"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          className="block w-full rounded-xl border p-3"
        />
        {error ? (
          <p role="alert" className="font-bold text-red-700">
            {error}
          </p>
        ) : null}
        <button
          disabled={busy}
          className="rounded-xl bg-slate-950 px-5 py-3 font-black text-white disabled:opacity-60"
        >
          {busy ? 'Uploading…' : 'Upload document'}
        </button>
      </form>
    </div>
  );
}

export default function DocumentUploadPage() {
  return (
    <Suspense
      fallback={<div className="mx-auto max-w-xl p-6 text-slate-700">Loading document upload…</div>}
    >
      <DocumentUploadForm />
    </Suspense>
  );
}
