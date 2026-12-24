'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function NdaForm({ documentText }: { documentText: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [signerName, setSignerName] = useState('');
  const [signatureData, setSignatureData] = useState('');
  const [agreed, setAgreed] = useState(false);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch('/api/admin/hub-operator/nda', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signerName, signatureData, agreed }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error || 'The signature could not be recorded.');
        }
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The signature could not be recorded.');
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="max-h-[480px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5">
        <pre className="whitespace-pre-wrap font-sans text-sm leading-6 text-slate-800">{documentText}</pre>
      </div>
      <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
          Full legal name
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm normal-case tracking-normal text-slate-900"
            value={signerName}
            onChange={(event) => setSignerName(event.target.value)}
            required
          />
        </label>
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
          Type your name again as your signature
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm normal-case tracking-normal text-slate-900"
            value={signatureData}
            onChange={(event) => setSignatureData(event.target.value)}
            required
          />
        </label>
        <label className="flex items-start gap-2 text-sm leading-6 text-slate-700 md:col-span-2">
          <input type="checkbox" className="mt-1.5" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
          I have read this agreement, I understand it, and I agree to be bound by it. I understand my typed name is my
          electronic signature and that the signed agreement is filed to my operator record.
        </label>
        {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800 md:col-span-2">{error}</p> : null}
        <div>
          <button className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={pending || !agreed}>
            {pending ? 'Signing…' : 'Sign the NDA'}
          </button>
        </div>
      </form>
    </div>
  );
}
