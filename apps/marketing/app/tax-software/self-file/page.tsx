'use client';
import Link from 'next/link';
import { TaxSiteShell } from '../_components/TaxSiteShell';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TaxSecurityVerification } from '../_components/TaxSecurityVerification';
type TaxReturn = { id: string; tax_year: number; filing_status: string; status: string };
export default function SelfFilePage() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [returns, setReturns] = useState<TaxReturn[]>([]);
  const [selected, setSelected] = useState('');
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [filingStatus, setFilingStatus] = useState('single');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch('/api/tax/returns', { cache: 'no-store' });
        const b = await res.json();
        if (!active) return;
        if (res.status === 401) {
          setUnauthorized(true);
          return;
        }
        if (b.code === 'MFA_REQUIRED') {
          setVerificationRequired(true);
          return;
        }
        if (!res.ok) throw Error(b.error || 'Unable to load returns');
        setReturns(b.returns);
        setAccountEmail(b.accountEmail ?? null);
        const saved = sessionStorage.getItem('sfc:active-return-id');
        if (b.returns.some((r: TaxReturn) => r.id === saved)) setSelected(saved!);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load returns');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  function choose(id: string) {
    setSelected(id);
    sessionStorage.setItem('sfc:active-return-id', id);
  }
  async function start() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/tax/returns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ taxYear: 2026, filingStatus }),
      });
      const b = await res.json();
      if (res.status === 401) {
        setUnauthorized(true);
        return;
      }
      if (b.code === 'MFA_REQUIRED') {
        setVerificationRequired(true);
        return;
      }
      if (!res.ok) throw Error(b.error || 'Unable to start return');
      choose(b.returnId);
      setReturns((r) => [
        { id: b.returnId, tax_year: 2026, filing_status: filingStatus, status: 'in_progress' },
        ...r,
      ]);
      router.push('/tax-software/self-file/return?returnId=' + encodeURIComponent(b.returnId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start return');
    } finally {
      setBusy(false);
    }
  }
  async function importW2(file: File) {
    if (!selected) {
      setError('Choose or start a return first.');
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Upload a JPEG, PNG, or WebP image.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.set('file', file);
      fd.set('documentType', 'w2');
      fd.set('programContext', 'tax-self-file');
      const res = await fetch('/api/ocr/extract', { method: 'POST', body: fd });
      const b = await res.json();
      if (!res.ok || !b.success) throw Error(b.error || 'Unable to read W-2');
      sessionStorage.setItem('sfc:w2-import', JSON.stringify(b.data));
      sessionStorage.setItem('sfc:w2-import-return-id', selected);
      sessionStorage.setItem('sfc:w2-file-name', file.name);
      choose(selected);
      router.push('/tax-software/self-file/w2/confirm?returnId=' + encodeURIComponent(selected));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to read W-2');
    } finally {
      setBusy(false);
    }
  }
  return (
    <TaxSiteShell>
      <main className="min-h-screen bg-slate-50 text-slate-950">
        <div className="mx-auto max-w-4xl px-6 py-12">
          <Link href="/tax" className="font-semibold text-sky-800">
            ← Supersonic Fast Cash
          </Link>
          <h1 className="mt-8 text-4xl font-bold">Let’s get your taxes ready</h1>
          <p className="mt-4 text-lg text-slate-600">
            Answer the guided interview, upload your documents securely,
            review your full return line by line, and sign. This workspace
            prepares your return; it does not submit it to the IRS. Finish by
            print/sign/mail, or authorize a preparer to e-file with Form
            8879, then track your return here.
          </p>
          {accountEmail && (
            <p className="mt-5 break-words text-sm text-slate-700">
              Signed in as {accountEmail}.{' '}
              <Link href="/tax-software/login" className="font-semibold text-sky-800 underline">
                Switch account
              </Link>
            </p>
          )}
          {verificationRequired ? (
            <TaxSecurityVerification onVerified={() => window.location.reload()} />
          ) : loading ? (
            <p className="mt-8">Loading your returns…</p>
          ) : unauthorized ? (
            <div className="mt-8 rounded-2xl bg-white p-8">
              <h2 className="text-2xl font-bold">Sign in to your secure workspace</h2>
              <p className="mt-3">Your return and tax documents are private to your account.</p>
              <Link
                href="/tax-software/login"
                className="mt-5 inline-flex rounded-xl bg-sky-800 px-6 py-3 font-semibold text-white"
              >
                Sign in
              </Link>
            </div>
          ) : (
            <>
              <section className="mt-8 rounded-2xl bg-white p-8">
                <h2 className="text-2xl font-bold">Start a 2026 return</h2>
                <label className="mt-5 block font-semibold" htmlFor="filing-status">
                  Filing status
                </label>
                <select
                  id="filing-status"
                  value={filingStatus}
                  onChange={(e) => setFilingStatus(e.target.value)}
                  className="mt-2 w-full rounded-lg border p-3"
                >
                  {[
                    ['single', 'Single'],
                    ['married_joint', 'Married filing jointly'],
                    ['married_separate', 'Married filing separately'],
                    ['head_of_household', 'Head of household'],
                    ['qualifying_surviving_spouse', 'Qualifying surviving spouse'],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => void start()}
                  disabled={busy}
                  className="mt-5 rounded-xl bg-sky-800 px-6 py-3 font-semibold text-white disabled:opacity-50"
                >
                  Start return
                </button>
              </section>
              {returns.length > 0 && (
                <section className="mt-6 rounded-2xl bg-white p-8">
                  <h2 className="text-2xl font-bold">Continue your return</h2>
                  <label htmlFor="active-return" className="mt-4 block font-semibold">
                    Active return
                  </label>
                  <select
                    id="active-return"
                    value={selected}
                    onChange={(e) => choose(e.target.value)}
                    className="mt-2 w-full rounded-lg border p-3"
                  >
                    <option value="">Choose a return</option>
                    {returns.map((r, i) => (
                      <option key={r.id} value={r.id}>
                        {r.tax_year} · {r.filing_status.replaceAll('_', ' ')} ·{' '}
                        {r.status.replaceAll('_', ' ')} · Return {i + 1}
                      </option>
                    ))}
                  </select>
                  {selected && (
                    <Link
                      href={
                        '/tax-software/self-file/return?returnId=' + encodeURIComponent(selected)
                      }
                      className="mt-4 inline-flex font-semibold text-sky-800"
                    >
                      Open interview and review →
                    </Link>
                  )}
                  <h3 className="mt-8 text-xl font-bold">Import a W-2</h3>
                  <p className="mt-2 text-slate-600">
                    Use a JPEG, PNG, or WebP image. Review every extracted amount before saving.
                  </p>
                  <input
                    ref={input}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importW2(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    onClick={() => input.current?.click()}
                    disabled={busy || !selected}
                    className="mt-4 rounded-xl bg-sky-800 px-6 py-3 font-semibold text-white disabled:opacity-50"
                  >
                    {busy ? 'Working…' : 'Upload W-2'}
                  </button>
                  {selected && (
                    <Link
                      href={
                        '/tax-software/self-file/w2/confirm?manual=1&returnId=' +
                        encodeURIComponent(selected)
                      }
                      className="ml-4 inline-flex min-h-12 items-center font-semibold text-sky-800 underline"
                    >
                      Enter a W-2 manually →
                    </Link>
                  )}
                </section>
              )}
              <section className="mt-6 rounded-2xl bg-white p-8">
                <h2 className="text-2xl font-bold">Track your return and refund</h2>
                <p className="mt-3 text-slate-600">
                  Open a return to see its tracker: in progress, calculated,
                  signed, packet downloaded, mailed or preparer-filed, and
                  refund received. Steps after filing are reported by you or
                  your preparer — the IRS is the source of truth for refund
                  status.
                </p>
                <a
                  href="https://www.irs.gov/refunds"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 inline-flex font-semibold text-sky-800 underline"
                >
                  IRS Where&apos;s My Refund →
                </a>
              </section>
            </>
          )}
          {error && (
            <p role="alert" className="mt-5 rounded-lg bg-red-50 p-4 font-semibold text-red-800">
              {error}
            </p>
          )}
        </div>
      </main>
    </TaxSiteShell>
  );
}
