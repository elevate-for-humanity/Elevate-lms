'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

/**
 * Return completion panels (Dec 27, 2026): the three functions the
 * parity census proved missing, wired into the self-file workspace —
 * paying tax owed through IRS channels with the confirmation recorded,
 * the Audit Defense product (enroll + notice claim), and the payroll
 * W-2 import (guided portal path + honest partner gates). Each panel
 * talks only to its own /api/tax/returns/* route; money for tax owed
 * moves between the customer and the IRS, never through this office.
 */

type Payment = {
  id: string;
  channel: string;
  amount_cents: number;
  confirmation_reference: string;
  paid_on: string | null;
  created_at: string;
};
type Channel = {
  id: string;
  label: string;
  url: string;
  note: string;
  confirmationLabel: string;
  confirmationRequired: boolean;
};
type Enrollment = { id: string; status: string; price_cents: number | null } | null;
type Claim = {
  id: string;
  notice_type: string;
  notice_date: string;
  description: string;
  status: string;
  created_at: string;
};
type Provider = { id: string; label: string; kind: string; partnerGate: string | null; portalUrl: string | null; note: string | null };
type W2Import = { id: string; provider_id: string; status: string; employer_name: string | null };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const inputCls = 'mt-1 block w-full rounded-lg border p-3';
const primaryBtn =
  'rounded-xl bg-sky-800 px-5 py-3 font-semibold text-white disabled:opacity-50';

export function ReturnCompletionPanels({
  returnId,
  amountOwed,
}: {
  returnId: string;
  amountOwed: number;
}) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [owedCents, setOwedCents] = useState(Math.round(amountOwed * 100));
  const [remainingCents, setRemainingCents] = useState(Math.round(amountOwed * 100));
  const [installmentUrl, setInstallmentUrl] = useState('');
  const [product, setProduct] = useState<{
    name: string;
    priceCents: number | null;
    salesActive: boolean;
    coverage: string[];
    exclusions: string[];
  } | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment>(null);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [imports, setImports] = useState<W2Import[]>([]);
  const [steps, setSteps] = useState<string[]>([]);
  const [gate, setGate] = useState('');
  const [fetched, setFetched] = useState<Record<string, string | number | null> | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const [pay, def, w2] = await Promise.all([
        fetch(`/api/tax/returns/payments?returnId=${returnId}`, { cache: 'no-store' }).then((r) =>
          r.ok ? r.json() : null,
        ),
        fetch(`/api/tax/returns/audit-defense?returnId=${returnId}`, { cache: 'no-store' }).then(
          (r) => (r.ok ? r.json() : null),
        ),
        fetch(`/api/tax/returns/w2-import?returnId=${returnId}`, { cache: 'no-store' }).then((r) =>
          r.ok ? r.json() : null,
        ),
      ]);
      if (pay) {
        setChannels(pay.channels ?? []);
        setPayments(pay.payments ?? []);
        setOwedCents(pay.amountOwedCents ?? 0);
        setRemainingCents(pay.remainingCents ?? 0);
        setInstallmentUrl(pay.installmentAgreementUrl ?? '');
      }
      if (def) {
        setProduct(def.product ?? null);
        setEnrollment(def.enrollment ?? null);
        setClaims(def.claims ?? []);
      }
      if (w2) {
        setProviders(w2.providers ?? []);
        setImports(w2.imports ?? []);
      }
    } catch {
      /* Panels are additive; a failed read leaves the return page intact. */
    }
  }, [returnId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function recordPayment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy('payment');
    setMessage('');
    try {
      const r = await fetch('/api/tax/returns/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record_payment',
          returnId,
          channel: form.get('channel'),
          amountCents: Math.round(Number(form.get('amount')) * 100),
          confirmationReference: form.get('confirmationReference'),
          paidOn: form.get('paidOn'),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Unable to record the payment.');
      setMessage('Payment recorded on your return. Keep your IRS confirmation with your records.');
      e.currentTarget.reset();
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to record the payment.');
    } finally {
      setBusy('');
    }
  }

  async function enroll() {
    setBusy('enroll');
    setMessage('');
    try {
      const r = await fetch('/api/tax/returns/audit-defense', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enroll', returnId }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Unable to enroll.');
      setMessage(
        'This return is reserved for Audit Defense. The office will confirm your coverage and price before anything is charged.',
      );
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to enroll.');
    } finally {
      setBusy('');
    }
  }

  async function fileClaim(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy('claim');
    setMessage('');
    try {
      const r = await fetch('/api/tax/returns/audit-defense', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'file_claim',
          returnId,
          noticeType: form.get('noticeType'),
          noticeDate: form.get('noticeDate'),
          description: form.get('description'),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Unable to file the claim.');
      setMessage('Your notice claim is with the office. They work claims in deadline order.');
      e.currentTarget.reset();
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to file the claim.');
    } finally {
      setBusy('');
    }
  }

  async function startImport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy('import');
    setSteps([]);
    setGate('');
    setFetched(null);
    try {
      const r = await fetch('/api/tax/returns/w2-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start_import',
          returnId,
          providerId: form.get('providerId'),
          employerName: form.get('employerName'),
          employeeRef: form.get('employeeRef'),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Unable to start the import.');
      if (result.steps) setSteps(result.steps);
      if (result.gate) setGate(result.gate);
      if (result.fields) setFetched(result.fields);
      await load();
    } catch (err) {
      setGate(err instanceof Error ? err.message : 'Unable to start the import.');
    } finally {
      setBusy('');
    }
  }

  function reviewFetched() {
    if (!fetched) return;
    try {
      sessionStorage.setItem('sfc:w2-import', JSON.stringify(fetched));
      sessionStorage.setItem('sfc:w2-import-return-id', returnId);
      sessionStorage.setItem('sfc:w2-file-name', 'Our payroll record');
    } catch {
      /* the confirm screen also offers manual entry */
    }
    window.location.href = `/tax-software/self-file/w2/confirm?returnId=${encodeURIComponent(returnId)}`;
  }

  return (
    <div className="space-y-5">
      {owedCents > 0 && (
        <section className="rounded-2xl bg-white p-6">
          <h2 className="text-xl font-bold">Pay your tax owed</h2>
          <p className="mt-3 text-sm text-slate-600">
            You owe the IRS {money(owedCents)}. Pay the IRS directly through one of its own
            channels — your tax payment never goes through this office — then record the
            confirmation here so it stays on your return.
            {remainingCents > 0
              ? ` Recorded so far: ${money(owedCents - remainingCents)}. Still to pay: ${money(remainingCents)}.`
              : ' Your recorded payments cover the full amount owed.'}
          </p>
          <ul className="mt-4 space-y-3">
            {channels.map((c) => (
              <li key={c.id} className="rounded-xl bg-slate-50 p-4">
                <a
                  className="font-bold text-sky-800 underline"
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {c.label}
                </a>
                <p className="mt-1 text-sm text-slate-600">{c.note}</p>
              </li>
            ))}
          </ul>
          {installmentUrl && (
            <p className="mt-3 text-sm">
              Cannot pay it all now?{' '}
              <a className="font-bold underline" href={installmentUrl} target="_blank" rel="noreferrer">
                Set up an IRS payment plan
              </a>{' '}
              — Form 9465 in your packet asks for the same plan on paper.
            </p>
          )}
          <form onSubmit={recordPayment} className="mt-5 grid gap-3">
            <label className="text-sm font-bold">
              How you paid
              <select name="channel" required className={inputCls} defaultValue="irs_direct_pay">
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-bold">
              Amount paid (USD)
              <input
                name="amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                className={inputCls}
                defaultValue={(remainingCents / 100).toFixed(2)}
              />
            </label>
            <label className="text-sm font-bold">
              Confirmation reference
              <input name="confirmationReference" maxLength={120} className={inputCls} />
            </label>
            <label className="text-sm font-bold">
              Date paid
              <input name="paidOn" type="date" className={inputCls} />
            </label>
            <button className={primaryBtn} disabled={busy === 'payment'}>
              {busy === 'payment' ? 'Recording…' : 'Record payment on my return'}
            </button>
          </form>
          {payments.length > 0 && (
            <ul className="mt-4 space-y-2 text-sm">
              {payments.map((p) => (
                <li key={p.id} className="rounded-lg bg-emerald-50 p-3">
                  {money(p.amount_cents)} · {p.channel.replaceAll('_', ' ')} ·{' '}
                  {p.confirmation_reference || 'no reference recorded'}
                  {p.paid_on ? ` · ${p.paid_on}` : ''}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-2xl bg-white p-6">
        <h2 className="text-xl font-bold">Get a W-2 from your payroll provider</h2>
        <p className="mt-3 text-sm text-slate-600">
          Already have the W-2 file? The upload on this page reads it and asks you to confirm
          every figure. To pull it from a payroll provider, start here — we never ask for your
          payroll password.
        </p>
        <form onSubmit={startImport} className="mt-4 grid gap-3">
          <label className="text-sm font-bold">
            Provider
            <select name="providerId" required className={inputCls} defaultValue="own_payroll">
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {providers.find((p) => p.id === 'own_payroll')?.note && (
            <p className="text-sm leading-6 text-slate-600">
              {providers.find((p) => p.id === 'own_payroll')?.note}
            </p>
          )}
          <label className="text-sm font-bold">
            Employer (optional)
            <input name="employerName" maxLength={200} className={inputCls} />
          </label>
          <label className="text-sm font-bold">
            Employee ID or name on your pay records (only for Our own payroll)
            <input name="employeeRef" maxLength={120} className={inputCls} />
          </label>
          <button className={primaryBtn} disabled={busy === 'import'}>
            {busy === 'import' ? 'Starting…' : 'Start W-2 import'}
          </button>
        </form>
        {steps.length > 0 && (
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        )}
        {fetched && (
          <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm leading-6">
            <p className="font-bold">Your W-2 figures, pulled from our payroll record:</p>
            <ul className="mt-2 space-y-1">
              <li>Employer: {String(fetched.employerName ?? '—')}{fetched.employerEin ? ` · EIN ${String(fetched.employerEin)}` : ''}</li>
              <li>Wages: {fetched.wages != null ? `$${Number(fetched.wages).toFixed(2)}` : '—'} · Federal withheld: {fetched.federalWithholding != null ? `$${Number(fetched.federalWithholding).toFixed(2)}` : '—'}</li>
              <li>Social Security wages: {fetched.socialSecurityWages != null ? `$${Number(fetched.socialSecurityWages).toFixed(2)}` : '—'} · Medicare wages: {fetched.medicareWages != null ? `$${Number(fetched.medicareWages).toFixed(2)}` : '—'}</li>
            </ul>
            <button type="button" onClick={reviewFetched} className={`${primaryBtn} mt-3`}>
              Review and confirm these figures
            </button>
            <p className="mt-2 text-slate-600">
              Nothing reaches your return until you confirm every figure on the next screen
              against your issued W-2.
            </p>
          </div>
        )}
        {gate && (
          <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm leading-6" role="status">
            {gate}
          </p>
        )}
        {imports.length > 0 && (
          <ul className="mt-4 space-y-2 text-sm">
            {imports.map((i) => (
              <li key={i.id} className="rounded-lg bg-slate-50 p-3">
                {i.provider_id.replaceAll('_', ' ')}
                {i.employer_name ? ` · ${i.employer_name}` : ''} · {i.status.replaceAll('_', ' ')}
              </li>
            ))}
          </ul>
        )}
      </section>

      {product && (
        <section className="rounded-2xl bg-white p-6">
          <h2 className="text-xl font-bold">{product.name}</h2>
          <p className="mt-3 text-sm text-slate-600">
            If the IRS or your state writes to you about this return, this office stands behind
            it — a named preparer works the notice with you.
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6">
            {product.coverage.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-600">
            {product.exclusions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {!enrollment ? (
            <>
              <p className="mt-4 text-sm font-semibold">
                {product.priceCents === null
                  ? 'Enrollment is open as a reservation — the office confirms your price before anything is charged.'
                  : `Price: ${money(product.priceCents)} for this return.`}
              </p>
              <button className={primaryBtn + ' mt-3'} onClick={() => void enroll()} disabled={busy === 'enroll'}>
                {busy === 'enroll' ? 'Reserving…' : 'Attach Audit Defense to this return'}
              </button>
            </>
          ) : (
            <>
              <p className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm font-semibold" role="status">
                This return is covered — status: {enrollment.status.replaceAll('_', ' ')}.
              </p>
              <form onSubmit={fileClaim} className="mt-4 grid gap-3">
                <h3 className="font-bold">Received a notice? Open a claim</h3>
                <label className="text-sm font-bold">
                  Kind of notice
                  <select name="noticeType" required className={inputCls} defaultValue="cp_notice">
                    <option value="examination">Examination / audit letter</option>
                    <option value="cp_notice">CP notice</option>
                    <option value="notice_of_deficiency">Notice of deficiency (90-day letter)</option>
                    <option value="penalty_notice">Penalty notice</option>
                    <option value="other">Another IRS or state notice</option>
                  </select>
                </label>
                <label className="text-sm font-bold">
                  Date on the notice
                  <input name="noticeDate" type="date" required className={inputCls} />
                </label>
                <label className="text-sm font-bold">
                  What the notice says
                  <textarea name="description" required minLength={10} maxLength={4000} rows={3} className={inputCls} />
                </label>
                <button className={primaryBtn} disabled={busy === 'claim'}>
                  {busy === 'claim' ? 'Filing…' : 'File notice claim'}
                </button>
              </form>
              {claims.length > 0 && (
                <ul className="mt-4 space-y-2 text-sm">
                  {claims.map((c) => (
                    <li key={c.id} className="rounded-lg bg-slate-50 p-3">
                      {c.notice_type.replaceAll('_', ' ')} · notice dated {c.notice_date} ·{' '}
                      {c.status.replaceAll('_', ' ')}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}
      {message && (
        <p role="status" className="rounded-xl bg-sky-50 p-4 text-sm font-semibold">
          {message}
        </p>
      )}
    </div>
  );
}
