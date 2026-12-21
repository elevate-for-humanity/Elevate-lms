'use client';
import { useEffect, useState } from 'react';

type Catalog = { targets: any[]; products: any[]; courses: any[]; credentials: any[]; programCredentials: any[]; selections?: any[]; requests?: any[] };
export default function ExamVerificationPanel() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState('target');
  async function load() {
    const response = await fetch('/api/admin/testing/exam-verification', { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Exam verification could not be loaded.');
    setCatalog(body);
  }
  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = Object.fromEntries(form.entries());
    if (kind === 'identity') body.expectedUpdatedAt = catalog?.credentials.find(credential => credential.id === body.credentialId)?.updated_at;
    body.kind = kind; body.confirmIssuerEvidence = form.get('confirmIssuerEvidence') === 'on';
    body.allowExternal = form.get('allowExternal') === 'on';
    if (kind === 'product') {
      body.examKeys = String(form.get('examKeys') || '').split(/\s*,\s*/).filter(Boolean);
      body.amountCents = Math.round(Number(form.get('price')) * 100);
      body.validUntil = new Date(String(form.get('validUntil'))).toISOString();
    }
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/testing/exam-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setMessage('Verified entry saved. No voucher was purchased or assigned.'); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Verification could not be saved.'); }
    finally { setBusy(false); }
  }
  async function recordVoucher(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = new FormData(event.currentTarget);
    const requestId = String(form.get('requestId') || '');
    setBusy(true);setMessage('');
    try {
      const response = await fetch(`/api/admin/testing/certiport-requests/${encodeURIComponent(requestId)}/voucher`, {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({voucherCode:form.get('voucherCode'),
          issuerEvidence:form.get('issuerEvidence'),expiresAt:new Date(String(form.get('expiresAt'))).toISOString(),confirmUnused:form.get('confirmUnused')==='on'}) });
      const outcome=await response.json();if(!response.ok)throw new Error(outcome.error);
      setMessage('Verified voucher evidence recorded for the original student. No issuer purchase or reassignment was performed.');await load();
    }catch(error){setMessage(error instanceof Error?error.message:'Voucher evidence could not be recorded.');}
    finally{setBusy(false);}
  }
  const unmapped = catalog?.programCredentials.filter(relationship => !catalog.targets.some(target => target.active && target.program_id === relationship.program_id && target.credential_id === relationship.credential_id)) ?? [];
  return <section className="my-6 rounded-2xl border bg-white p-6" aria-labelledby="exam-verification-heading">
    <h2 id="exam-verification-heading" className="text-2xl font-bold">Course and exam verification</h2>
    <p className="mt-2">Verify the enrolled course, exact issuer exam and exam-only voucher before purchase, assignment or scheduling. Existing learner progress and valid assignments are preserved.</p>
    {message ? <p role="status" className="mt-3 rounded-lg bg-blue-50 p-3">{message}</p> : null}
    {catalog ? <>
      <p className="mt-4 font-bold">{unmapped.length} program credential relationships need course/exam review · {catalog.products.filter(product => product.active).length} approved exam-only products</p>
      <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Exact exam</th><th>Version / language</th><th>Course</th><th>Evidence</th><th>Status</th></tr></thead><tbody>{catalog.targets.map(target => <tr key={target.id} className="border-t"><td className="p-2">{target.exam_name}</td><td>{target.exam_version} / {target.language}</td><td>{catalog.courses.find(course => course.id === target.course_id)?.title ?? 'Course review required'}</td><td><a className="underline" href={target.official_source} rel="noreferrer" target="_blank">Issuer evidence</a></td><td>{target.active ? 'Approved mapping' : 'Review required'}</td></tr>)}</tbody></table></div>
      <details className="mt-4"><summary className="cursor-pointer font-bold">Relationships needing review</summary><ul className="mt-2 list-disc pl-6">{unmapped.map((row, index) => <li key={index}>{catalog.credentials.find(credential => credential.id === row.credential_id)?.name ?? 'Credential requires registry review'} · Program {row.program_id}</li>)}</ul></details>
      <details className="mt-5"><summary className="cursor-pointer font-bold">Approve issuer evidence (administrators)</summary>
        <p className="mt-2">Confirm the institution’s catalog, exact version and language, delivery channel, price and exam-only SKU. A shared voucher family does not authorize other exams. Do not enter a course, practice-test bundle or retake add-on.</p>
        <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label>Review type<select className="mt-1 min-h-11 w-full rounded border p-2" value={kind} onChange={event => setKind(event.target.value)}><option value="identity">Credential’s official exam identity</option><option value="target">Course to exam mapping</option><option value="product">Exam-only voucher product</option></select></label>
          {kind !== 'product' ? <>
            {kind === 'target' ? <label>Published course<select required name="courseId" className="mt-1 min-h-11 w-full rounded border p-2"><option value="">Choose course</option>{catalog.courses.filter(course => course.metadata?.sourceVersion && !course.metadata?.ownerWithdrawal).map(course => <option key={course.id} value={course.id}>{course.title}</option>)}</select></label> : null}
            <label>Credential<select required name="credentialId" className="mt-1 min-h-11 w-full rounded border p-2"><option value="">Choose credential</option>{catalog.credentials.map(credential => <option key={credential.id} value={credential.id}>{credential.name}</option>)}</select></label>
            {['examCode', 'examName', 'examVersion', 'language'].map(field => <label key={field}>{({ examCode: 'Exact exam code', examName: 'Official exam title', examVersion: 'Exam version', language: 'Exam language' } as Record<string,string>)[field]}<input required name={field} className="mt-1 min-h-11 w-full rounded border p-2" /></label>)}
            <label className="flex items-center gap-2"><input type="checkbox" name="allowExternal" /> Available to verified testing-only candidates</label>
          </> : <>
            <label>Institutional exam-only SKU<input required name="vendorSku" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
            <label>Supported exact exam keys<input required name="examKeys" placeholder="EXAM:issuer-version:en-US" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
            <label>Verified retail price ($)<input required name="price" type="number" min="0.01" step="0.01" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
            <label>Approval valid until<input required name="validUntil" type="datetime-local" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
          </>}
          {(kind === 'identity' ? ['provider','officialSource'] : ['provider', 'channel', 'country', 'officialSource']).map(field => <label key={field}>{({ provider: 'Provider key', channel: 'Delivery channel', country: 'Country', officialSource: 'Issuer catalog or evidence URL' } as Record<string,string>)[field]}<input required name={field} type={field === 'officialSource' ? 'url' : 'text'} className="mt-1 min-h-11 w-full rounded border p-2" /></label>)}
          <label className="flex items-center gap-2 sm:col-span-2"><input required type="checkbox" name="confirmIssuerEvidence" /> I inspected the issuer evidence and confirm this exact mapping or exam-only product.</label>
          <button disabled={busy} className="min-h-11 rounded-lg bg-blue-800 p-3 font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save verified evidence'}</button>
        </form>
      </details>
      <details className="mt-5"><summary className="cursor-pointer font-bold">Record an issuer-verified voucher for an exam request</summary>
        <p className="mt-2">First verify the original student, exact exam, unused status and expiry in the issuer account. Existing voucher assignments cannot be replaced here.</p>
        <form onSubmit={recordVoucher} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label>Exam request<select required name="requestId" className="mt-1 min-h-11 w-full rounded border p-2"><option value="">Choose the original student and exam</option>{(catalog.requests??[]).filter(request=>request.status!=='voucher_assigned').map(request=><option key={request.id} value={request.id}>{request.student_name||request.student_email} — {request.exam_name} ({request.exam_code})</option>)}</select></label>
          <label>Voucher code<input required name="voucherCode" autoComplete="off" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
          <label>Issuer evidence reference<input required name="issuerEvidence" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
          <label>Issuer expiry<input required type="datetime-local" name="expiresAt" className="mt-1 min-h-11 w-full rounded border p-2" /></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input required type="checkbox" name="confirmUnused" /> I verified the original recipient and that this exact exam voucher is unused and unexpired.</label>
          <button disabled={busy} className="min-h-11 rounded-lg bg-blue-800 p-3 font-bold text-white disabled:opacity-50">Record verified voucher evidence</button>
        </form>
      </details>
      <p className="mt-4 text-sm">Manual issuer actions must use the verified exam and student shown on the approval. This dashboard does not purchase vouchers or reassign issuer inventory.</p>
    </> : !message ? <p role="status" className="mt-3">Loading exam verification…</p> : null}
  </section>;
}
