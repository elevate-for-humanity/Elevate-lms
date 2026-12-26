'use client';
import { useEffect, useState } from 'react';
import { siteUrls } from '@/lib/utils/site-urls';
import TestingCheckoutClient from '@/apps/marketing/app/testing/checkout/TestingCheckoutClient';

type Option = { targetId: string; enrollmentId: string | null; programSlug: string | null;
  courseTitle: string; examName: string; examCode: string; provider: string; version: string; language: string;
  products: Array<{ id: string; amountCents: number; country: string; channel: string }> };

export default function VerifiedExamBooking() {
  const [options, setOptions] = useState<Option[]>([]);
  const [selected, setSelected] = useState('');
  const [productId, setProductId] = useState('');
  const [approval, setApproval] = useState<{ id: string; payment_path?: string } | null>(null);
  const [payerEmail, setPayerEmail] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [groupCodes, setGroupCodes] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/testing/exam-selections', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (response.status === 401 || (response.ok && body.needsSignIn === true && body.authenticated === false)) { setNeedsSignIn(true); return; }
      if (!response.ok) throw new Error(body.error || 'Exam verification is unavailable.');
      setOptions(Array.isArray(body.options) ? body.options : []);
      setEmail(body.email || ''); setName(body.name || '');
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  const option = options.find((entry, i) => String(i) === selected);
  const product = option?.products.find(entry => entry.id === productId);
  async function approve() {
    if (!option || saving) return;
    setSaving(true); setError(''); setApproval(null);
    try {
      const response = await fetch('/api/testing/exam-selections', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId: option.targetId, enrollmentId: option.enrollmentId, productId: product?.id ?? null,
          payerEmail: payerEmail.trim() || email }) });
      const body = await response.json();
      if (!response.ok || !body.selection?.id) throw new Error(body.error || 'Exam verification failed.');
      if (option.provider === 'certiport') {
        const requested = await fetch('/api/certiport-exam/request', { method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selectionId:body.selection.id,enrollmentId:option.enrollmentId,examCode:option.examCode}) });
        const outcome = await requested.json();
        if (!requested.ok) throw new Error(outcome.error || 'Your exam request needs testing-team review.');
      }
      setApproval(body.selection);
    } catch (err) { setError(err instanceof Error ? err.message : 'Exam verification failed.'); }
    finally { setSaving(false); }
  }
  const ids = approval ? [approval.id, ...groupCodes.split(/[\s,]+/).filter(Boolean)] : [];
  if (loading) return <p role="status">Checking your enrolled courses and eligible examinations…</p>;
  if (needsSignIn) return <div className="rounded-xl bg-white p-6"><h3 className="text-xl font-bold">Verify your exam before payment</h3><p className="mt-3">Sign in with your own Elevate account so we can match your exam to your course. Testing-only candidates can use their verified account.</p><a className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-blue-800 px-5 text-white" href={`/login?next=${encodeURIComponent(new URL('/testing#booking',siteUrls.site).toString())}`}>Sign in to choose your exam</a></div>;
  return <div className="space-y-5">
    <div className="rounded-xl border bg-white p-6">
      <h3 className="text-xl font-bold">Match your course and examination</h3>
      {options.length ? <><label className="mt-4 block" htmlFor="verified-exam-choice">Your enrollment and eligible exam</label>
        <select id="verified-exam-choice" className="mt-2 min-h-12 w-full rounded-lg border p-3" value={selected} onChange={e => { setSelected(e.target.value); setProductId(''); setApproval(null); setGroupCodes(''); }}>
          <option value="">Choose your course and exam</option>{options.map((entry, i) => <option key={`${entry.targetId}:${entry.enrollmentId}`} value={i}>{entry.courseTitle} — {entry.examName} ({entry.version}, {entry.language})</option>)}
        </select>
        {option ? <><label htmlFor="verified-exam-product" className="mt-4 block">Exam voucher and delivery</label><select id="verified-exam-product" className="mt-2 min-h-12 w-full rounded-lg border p-3" value={productId} onChange={e => { setProductId(e.target.value); setApproval(null); }}>
          <option value="">Choose verified availability</option>{option.products.map(entry => <option key={entry.id} value={entry.id}>{entry.channel} · {entry.country} · ${(entry.amountCents / 100).toFixed(2)}</option>)}
        </select>{!option.products.length ? <p className="mt-3">Your exam match is available for review. The testing team must verify the exam-only voucher and price before payment.</p> : null}
        <label htmlFor="exam-payer-email" className="mt-4 block">Group organizer email, if someone else will pay</label><input id="exam-payer-email" type="email" className="mt-2 min-h-12 w-full rounded-lg border p-3" value={payerEmail} onChange={e => { setPayerEmail(e.target.value); setApproval(null); }} placeholder={email} />
        <button className="mt-4 min-h-11 rounded-lg bg-blue-800 px-5 py-3 font-bold text-white disabled:opacity-50" disabled={saving} onClick={approve}>{saving ? 'Verifying…' : 'Verify and request this exam'}</button></> : null}
      </> : <p className="mt-3">The testing team needs to verify an exam mapping for your current course or testing-only request before payment. <a className="underline" href="/contact">Request an exam review</a>.</p>}
      {error ? <p role="alert" className="mt-4 text-red-800">{error}</p> : null}
      {approval ? <div className="mt-4 rounded-lg bg-green-50 p-4"><p>Exam selection verified. Your exam approval code is <strong>{approval.id}</strong>.</p><p className="mt-2">{approval.payment_path === 'self_pay' ? 'For group payment, share this code only with the organizer you selected.' : 'The testing team will review your funding before any payment is requested.'}</p></div> : null}
    </div>
    {approval && approval.payment_path === 'self_pay' && product && option && (!payerEmail || payerEmail.trim().toLowerCase() === email.toLowerCase()) ? <>
      <div className="rounded-xl border bg-white p-6"><label htmlFor="exam-group-approvals" className="font-bold">Other participants’ exam approval codes (group bookings)</label><textarea id="exam-group-approvals" className="mt-2 w-full rounded-lg border p-3" value={groupCodes} onChange={e => setGroupCodes(e.target.value)} /><p>Each participant must verify their own enrollment and select your account as the payer. The exam and voucher must match for every participant.</p></div>
      <TestingCheckoutClient key={`${approval.id}:${ids.length}`} initialProvider={option.provider} initialExam={option.examName}
        verifiedSelectionIds={ids} verifiedName={name} verifiedEmail={email}
        providers={[{ key: option.provider, name: option.provider, exams: [{ name: option.examName, description: `${option.version} · ${option.language} · ${product.channel}`, durationMinutes: null, amountCents: Number(product.amountCents) }], addOn: null }]} />
    </> : null}
  </div>;
}
