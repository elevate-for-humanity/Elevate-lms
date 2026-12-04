'use client';

import { useState } from 'react';

export function ProgramHolderHandbookSignature({ existingSignedAt }: { existingSignedAt: string | null }) {
  const [signedAt, setSignedAt] = useState(existingSignedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function sign(data: FormData) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/program-holder/acknowledgements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          handbook: true,
          handbookVersion: 'v1',
          typedSignature: data.get('typedSignature'),
          electronicConsent: data.get('consent') === 'yes',
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.signedAt !== 'string') {
        throw new Error(result?.error || 'The signature could not be confirmed. Sign in again and retry.');
      }
      setSignedAt(result.signedAt);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The signature could not be confirmed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="sign-handbook" aria-labelledby="handbook-signing-heading"
      className="mt-6 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 id="handbook-signing-heading" className="text-xl font-black">Sign the Program Holder Handbook</h2>
      {signedAt ? (
        <p role="status" className="mt-2 font-semibold text-green-900">Your electronic signature is recorded.</p>
      ) : (
        <form action={sign} className="mt-3 space-y-4">
          <p>Review the handbook, type your full legal name, check the consent box, and select <strong>Sign handbook</strong>. You do not need to print, save, or upload a copy.</p>
          <label className="block text-sm font-semibold">
            Full legal name (your electronic signature)
            <input name="typedSignature" required minLength={2} maxLength={160} autoComplete="name"
              className="mt-1 block w-full max-w-md rounded-lg border px-3 py-2" />
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input name="consent" type="checkbox" value="yes" required className="mt-1" />
            I have read and accept the Program Holder Handbook and consent to sign it electronically with my typed name.
          </label>
          <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-blue-700 px-5 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? 'Recording signature…' : 'Sign handbook'}
          </button>
          {error && <p role="alert" className="font-semibold text-red-800">{error}</p>}
        </form>
      )}
    </section>
  );
}
