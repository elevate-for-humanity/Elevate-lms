'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { TaxSecurityVerification } from '../_components/TaxSecurityVerification';
import { practiceCases } from '@/lib/tax-software/training/practice';
type Progress = { module_id: string; completed_at: string | null; score: number; user_id?: string };
type OfficeData = {
  inquiries: {
    id: string;
    tax_year: number;
    status: string;
    created_at: string;
    payload: {
      name: string;
      email: string;
      phone?: string;
      service: string;
      message: string;
      caseClientId?: string;
    };
  }[];
  hasRecruitingAccess: boolean;
  ownedOfficeIds: string[];
  candidateCount: number;
  candidates: {
    id: string;
    name: string;
    preference: string;
    credential: string;
    status: string;
    pretestScore: number | null;
    finalScore: number | null;
    finalPassed: boolean;
  }[];
  offices: { id: string; office_name: string; office_code: string; status: string }[];
  returnCount: number;
  clientCount: number;
  stages: Record<string, number>;
  generatedAt: string;
  version: string;
  staff: { user_id: string; first_name: string; last_name: string }[];
  completions: Progress[];
  progress: Progress[];
  modules: {
    id: string;
    title: string;
    content: string;
    duration_minutes: number;
    question: { prompt: string; options: string[] } | null;
  }[];
};
type RefEntry = {
  id: string;
  title: string;
  citation: string;
  url: string;
  forms: string[];
  summary: string;
};
type AuditClaim = {
  id: string;
  notice_type: string;
  notice_date: string;
  description: string;
  status: string;
  created_at: string;
};
const button = 'rounded-xl bg-[#073ca2] px-5 py-3 font-bold text-white disabled:opacity-50';
export function Workspace() {
  const [data, setData] = useState<OfficeData | null>(null),
    [error, setError] = useState(''),
    [office, setOffice] = useState(''),
    [revision, setRevision] = useState(0),
    [tab, setTab] = useState('reports'),
    [answers, setAnswers] = useState<Record<string, number>>({}),
    [feedback, setFeedback] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(''),
    [refQuery, setRefQuery] = useState(''),
    [refResults, setRefResults] = useState<RefEntry[] | null>(null),
    [claims, setClaims] = useState<AuditClaim[] | null>(null);
  useEffect(() => {
    let active = true;
    setError('');
    void (async () => {
      try {
        const r = await fetch(
          '/api/tax/office' + (office ? '?office=' + encodeURIComponent(office) : ''),
          { cache: 'no-store' },
        );
        const result = await r.json();
        if (!r.ok) throw Error(result.error || 'OFFICE_UNAVAILABLE');
        if (active) setData(result);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'OFFICE_UNAVAILABLE');
      }
    })();
    return () => {
      active = false;
    };
  }, [office, revision]);
  useEffect(() => {
    if (!data) return;
    if (tab === 'reference' && refResults === null) void searchReference();
    if (tab === 'claims' && claims === null) void loadClaims();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, data]);
  async function submit(id: string) {
    setBusy(id);
    try {
      const r = await fetch('/api/tax/office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moduleId: id, answers: [answers[id]] }),
      });
      const result = await r.json();
      if (!r.ok) throw Error('Assessment could not be saved. Retry.');
      setFeedback((f) => ({
        ...f,
        [id]: result.passed ? '100% — knowledge check passed.' : 'Review the lesson and try again.',
      }));
      setRevision((v) => v + 1);
    } catch (e) {
      setFeedback((f) => ({ ...f, [id]: e instanceof Error ? e.message : 'Unable to save' }));
    } finally {
      setBusy('');
    }
  }
  async function searchReference(e?: FormEvent) {
    e?.preventDefault();
    setBusy('reference');
    try {
      const r = await fetch(
        '/api/tax/office/reference' +
          (refQuery.trim() ? '?q=' + encodeURIComponent(refQuery.trim()) : ''),
        { cache: 'no-store' },
      );
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'REFERENCE_UNAVAILABLE');
      setRefResults(result.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'REFERENCE_UNAVAILABLE');
    } finally {
      setBusy('');
    }
  }
  async function loadClaims() {
    setBusy('claims');
    try {
      const r = await fetch('/api/tax/office/audit-defense', { cache: 'no-store' });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'CLAIMS_UNAVAILABLE');
      setClaims(result.claims ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CLAIMS_UNAVAILABLE');
    } finally {
      setBusy('');
    }
  }
  async function setClaimStatus(claimId: string, status: string) {
    setBusy(claimId);
    try {
      const r = await fetch('/api/tax/office/audit-defense', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_claim_status', claimId, status }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'CLAIM_UPDATE_FAILED');
      setClaims((current) =>
        (current ?? []).map((c) => (c.id === claimId ? { ...c, status } : c)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CLAIM_UPDATE_FAILED');
    } finally {
      setBusy('');
    }
  }
  async function openCase(inquiryId: string) {
    const target = data?.offices.find(
      (o) => o.office_code === 'SFC-IND-001' && data.ownedOfficeIds.includes(o.id),
    );
    if (!target) {
      setError('Only the Supersonic office owner can open a preparation case from an inquiry.');
      return;
    }
    setBusy(inquiryId);
    try {
      const r = await fetch('/api/tax/office/preparation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'convert_inquiry', officeId: target.id, inquiryId }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'CASE_OPEN_FAILED');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'CASE_OPEN_FAILED');
    } finally {
      setBusy('');
    }
  }
  async function linkAgent(e: FormEvent<HTMLFormElement>, applicationId: string) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(applicationId);
    try {
      const response = await fetch('/api/tax/office/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId,
          officeId: form.get('officeId'),
          firstName: form.get('firstName'),
          lastName: form.get('lastName'),
          ptin: form.get('ptin'),
          identityAndPtinVerified: form.get('verified') === 'on',
        }),
      });
      const result = await response.json();
      const messages: Record<string, string> = {
        INVALID_AGENT_LINK:
          'Enter verified names, a PTIN beginning with P followed by eight digits, and confirm identity verification.',
        AGENT_ALREADY_LINKED:
          'This account, email or PTIN is already linked. Review the existing preparer record.',
        VERIFIED_ACCOUNT_REQUIRED:
          'The applicant must verify the email on their existing account first.',
        OFFICE_OWNER_REQUIRED:
          'Only the authorized recruitment-office owner can link this applicant.',
      };
      if (!response.ok)
        throw Error(messages[result.error] ?? 'The agent could not be linked. Retry.');
      setFeedback((f) => ({ ...f, [applicationId]: result.message }));
      setRevision((v) => v + 1);
    } catch (e) {
      setFeedback((f) => ({
        ...f,
        [applicationId]: e instanceof Error ? e.message : 'The agent could not be linked.',
      }));
    } finally {
      setBusy('');
    }
  }
  if (error === 'MFA_REQUIRED')
    return <TaxSecurityVerification onVerified={() => setRevision((v) => v + 1)} />;
  if (error)
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6" role="alert">
        <h2 className="text-xl font-bold">
          {error === 'SIGN_IN_REQUIRED'
            ? 'Sign in to your office'
            : error === 'OFFICE_ACCESS_REQUIRED'
              ? 'Office assignment required'
              : 'Workspace temporarily unavailable'}
        </h2>
        <p className="mt-3">
          Use your assigned Supersonic account. Ask the office owner to verify access if needed.
        </p>
        <a className="mt-4 inline-block font-bold underline" href="/tax-software/login">
          Sign in
        </a>
        <button className="ml-5 underline" onClick={() => setRevision((v) => v + 1)}>
          Retry
        </button>
      </div>
    );
  if (!data) return <p role="status">Loading your private workspace…</p>;
  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap gap-3 print:hidden" aria-label="Office sections">
        {[
          ['reports', 'Reports'],
          ['training', 'Staff training'],
          ['practice', 'Mock documents'],
          ['reference', 'Desk reference'],
          ['claims', 'Audit claims'],
          ...(data.hasRecruitingAccess
            ? [
                ['inquiries', 'Customer inquiries'],
                ['recruiting', 'Hiring progress'],
              ]
            : []),
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? button : 'rounded-xl border px-5 py-3 font-bold'}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
        <a className="rounded-xl border px-5 py-3 font-bold" href="/api/tax/office?download=manual">
          Download staff manual
        </a>
      </nav>
      {tab === 'reports' && (
        <>
          <label className="block font-bold">
            Office
            <select
              className="ml-3 rounded-lg border p-3"
              value={office}
              onChange={(e) => setOffice(e.target.value)}
            >
              <option value="">All assigned offices</option>
              {data.offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.office_name} ({o.office_code})
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm text-slate-600">
            Tax year 2026 · Updated {new Date(data.generatedAt).toLocaleString()}
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ['Client records', data.clientCount],
              ['Office returns', data.returnCount],
              ['Active staff', data.staff.length],
            ].map(([label, count]) => (
              <article key={label} className="rounded-2xl border border-blue-200 p-6">
                <h2 className="text-sm font-bold text-slate-600">{label}</h2>
                <p className="mt-3 text-4xl font-black text-[#073ca2]">{count}</p>
              </article>
            ))}
          </div>
          <section>
            <h2 className="text-2xl font-bold">Preparation stages</h2>
            <p className="mt-2 text-sm text-slate-600">
              Owners see their office returns; preparers see assigned returns. These are saved
              preparation statuses, not independently verified IRS or bank results.
            </p>
            {Object.entries(data.stages).length ? (
              <ul className="mt-4 grid gap-3 sm:grid-cols-3">
                {Object.entries(data.stages).map(([stage, count]) => (
                  <li className="rounded-xl bg-slate-50 p-4" key={stage}>
                    {stage.replaceAll('_', ' ')}: <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 rounded-xl bg-slate-50 p-5">
                No TY2026 office returns recorded yet.
              </p>
            )}
          </section>
          <section>
            <h2 className="text-2xl font-bold">Staff learning report</h2>
            <ul className="mt-4 space-y-3">
              {data.staff.map((s) => (
                <li className="rounded-xl border p-4" key={s.user_id}>
                  {s.first_name} {s.last_name}:{' '}
                  {data.completions.filter((p) => p.user_id === s.user_id && p.completed_at).length}
                  /{data.modules.length} knowledge checks complete
                </li>
              ))}
            </ul>
            {!data.staff.length && (
              <p className="mt-3">
                No active preparers assigned yet. Your personal training is available in Staff
                training.
              </p>
            )}
          </section>
          <section className="rounded-2xl bg-amber-50 p-6">
            <h2 className="text-xl font-bold">Drake and EPS reconciliation</h2>
            <p className="mt-3 leading-7">
              Automatic provider synchronization is not enabled in these reports. Reconcile filing
              acknowledgments in Drake and funding in EPS. An exported or prepared return must not
              be counted as accepted or funded.
            </p>
          </section>
        </>
      )}
      {tab === 'training' && (
        <>
          <section className="rounded-2xl bg-[#e7efff] p-6">
            <h2 className="text-2xl font-bold">Learn your Supersonic workflow</h2>
            <p className="mt-3 leading-7">
              Preparers complete modules 1–6. Managers add module 7. Central administrators complete
              all eight. Then complete the mock-document exercises and a supervisor practical
              review. Knowledge checks are internal orientation records, not a filing credential.
            </p>
            <p className="mt-3 font-bold">
              {data.progress.filter((p) => p.completed_at).length}/{data.modules.length} knowledge
              checks complete · Version {data.version}
            </p>
          </section>
          {data.modules.map((m, i) => (
            <article key={m.id} className="rounded-2xl border border-blue-200 p-6">
              <p className="text-sm font-bold text-[#073ca2]">MODULE {i + 1}</p>
              <h2 className="mt-2 text-2xl font-bold">{m.title}</h2>
              {m.content.split('\n\n').map((section, si) => {
                const [title, ...body] = section.split('\n');
                return (
                  <section key={si} className="mt-5">
                    <h3 className="font-bold">{title}</h3>
                    <p className="mt-2 leading-7 text-slate-700">{body.join('\n')}</p>
                  </section>
                );
              })}
              {m.question && (
                <fieldset className="mt-6 rounded-xl bg-slate-50 p-4">
                  <legend className="font-bold">Knowledge check</legend>
                  <p>{m.question.prompt}</p>
                  {m.question.options.map((option, index) => (
                    <label key={option} className="mt-3 flex gap-3">
                      <input
                        type="radio"
                        name={m.id}
                        checked={answers[m.id] === index}
                        onChange={() => setAnswers((a) => ({ ...a, [m.id]: index }))}
                      />
                      {option}
                    </label>
                  ))}
                </fieldset>
              )}
              <button
                className={button + ' mt-4'}
                disabled={answers[m.id] === undefined || busy === m.id}
                onClick={() => submit(m.id)}
              >
                Submit knowledge check
              </button>
              {data.progress.some((p) => p.module_id === m.id && p.completed_at) && (
                <span className="ml-4 font-bold text-green-800">Completed</span>
              )}
              {feedback[m.id] && (
                <p role="status" className="mt-4">
                  {feedback[m.id]}
                </p>
              )}
            </article>
          ))}
        </>
      )}
      {tab === 'inquiries' && data.hasRecruitingAccess && (
        <section>
          <h2 className="text-3xl font-bold">Supersonic customer inquiries</h2>
          <p className="mt-3">
            Most recent 100 requests. Contact details are visible only to the authorized office
            owner.
          </p>
          <div className="mt-5 grid gap-5">
            {data.inquiries.map((q) => (
              <article key={q.id} className="rounded-xl border bg-white p-5 text-slate-950">
                <h3 className="text-xl font-bold">{q.payload.name}</h3>
                <p className="mt-2">
                  {q.tax_year} · {q.payload.service} · {q.status}
                </p>
                <p className="mt-2 break-words">
                  {q.payload.email} {q.payload.phone && ' · ' + q.payload.phone}
                </p>
                <p className="mt-4 whitespace-pre-wrap break-words">{q.payload.message}</p>
                <p className="mt-3 text-sm">Received {new Date(q.created_at).toLocaleString()}</p>
                {q.payload.caseClientId ? (
                  <p className="mt-3 font-semibold text-emerald-800">
                    Preparation case opened — this client is in the preparation queue. Their
                    return is prepared and filed through Drake; reconcile the Drake
                    acknowledgment to this case.
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={busy === q.id}
                    onClick={() => void openCase(q.id)}
                    className={button + ' mt-4'}
                  >
                    {busy === q.id ? 'Opening…' : 'Open preparation case'}
                  </button>
                )}
              </article>
            ))}
            {data.inquiries.length === 0 && <p>No customer inquiries received yet.</p>}
          </div>
        </section>
      )}
      {tab === 'recruiting' && data.hasRecruitingAccess && (
        <section>
          <h2 className="text-3xl font-bold">Professional hiring pipeline</h2>
          <p className="mt-3">
            {data.candidateCount} applications · Most recent 100 shown. Scores are internal
            assessments, not hiring decisions.
          </p>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {[
                    'Applicant',
                    'Preference',
                    'Credential declared',
                    'Initial test',
                    'Final test',
                    'Review',
                  ].map((h) => (
                    <th className="border-b p-3" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.candidates.map((c) => (
                  <tr key={c.id}>
                    <th className="border-b p-3" scope="row">
                      {c.name}
                    </th>
                    <td className="border-b p-3">{c.preference}</td>
                    <td className="border-b p-3">{c.credential}</td>
                    <td className="border-b p-3">
                      {c.pretestScore === null ? 'Not completed' : c.pretestScore + '%'}
                    </td>
                    <td className="border-b p-3">
                      {c.finalScore === null ? 'Not completed' : c.finalScore + '%'}
                    </td>
                    <td className="border-b p-3">
                      {c.finalPassed ? 'Supervisor/document review required' : c.status}
                      <details className="mt-3 min-w-64 rounded-lg border p-3">
                        <summary className="cursor-pointer py-2 font-bold">
                          Link agent for onboarding
                        </summary>
                        <form onSubmit={(e) => linkAgent(e, c.id)} className="mt-3 grid gap-3">
                          <p className="leading-6">
                            Link the applicant’s existing account. This creates a pending staff
                            record; it does not approve employment or grant client, IRS or bank
                            access.
                          </p>
                          <label>
                            Office
                            <select
                              name="officeId"
                              required
                              className="mt-1 block w-full rounded border p-2"
                            >
                              {data.offices
                                .filter((o) => data.ownedOfficeIds.includes(o.id))
                                .map((o) => (
                                  <option value={o.id} key={o.id}>
                                    {o.office_name}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label>
                            Verified first name
                            <input
                              name="firstName"
                              required
                              maxLength={100}
                              className="mt-1 block w-full rounded border p-2"
                            />
                          </label>
                          <label>
                            Verified last name
                            <input
                              name="lastName"
                              required
                              maxLength={100}
                              className="mt-1 block w-full rounded border p-2"
                            />
                          </label>
                          <label>
                            Verified PTIN
                            <input
                              name="ptin"
                              required
                              pattern="P[0-9]{8}"
                              maxLength={9}
                              autoComplete="off"
                              className="mt-1 block w-full rounded border p-2"
                            />
                          </label>
                          <label className="flex gap-2">
                            <input type="checkbox" name="verified" required />I verified this
                            applicant’s identity and PTIN through the approved private process.
                          </label>
                          <button className={button} disabled={Boolean(busy)}>
                            Link pending agent
                          </button>
                        </form>
                        {feedback[c.id] && (
                          <p role="status" className="mt-3 leading-6">
                            {feedback[c.id]}
                          </p>
                        )}
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-5 rounded-xl bg-amber-50 p-5 leading-7">
            Verify credentials, references, practical work, screening consent/provider results and
            required HR documents before an offer and production access. A screening provider and
            secure HR document workflow still need to be connected. This report does not run
            background checks or approve employment.
          </p>
        </section>
      )}
      {tab === 'practice' && (
        <>
          <h2 className="text-3xl font-bold">Mock document practice lab</h2>
          <p className="font-bold text-red-700">
            TRAINING ONLY — FICTIONAL. Never transmit these examples.
          </p>
          <button className={button + ' print:hidden'} onClick={() => window.print()}>
            Print practice documents
          </button>
          {practiceCases.map((c) => (
            <article key={c.title} className="rounded-2xl border-2 border-dashed p-6">
              <h3 className="text-2xl font-bold">{c.title}</h3>
              <p className="mt-2 font-bold">{c.name}</p>
              {c.documents.map(([title, body]) => (
                <section key={title} className="mt-5 rounded-xl bg-slate-50 p-5">
                  <h4 className="font-bold">{title}</h4>
                  <p className="mt-2 leading-7">{body}</p>
                </section>
              ))}
              <ol className="mt-5 list-decimal space-y-2 pl-5">
                {c.tasks.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ol>
              <details className="mt-5">
                <summary className="cursor-pointer font-bold">Review guide</summary>
                <p className="mt-2 leading-7">{c.key}</p>
              </details>
            </article>
          ))}
        </>
      )}
      {tab === 'reference' && (
        <section>
          <h2 className="text-3xl font-bold">Preparer desk reference</h2>
          <p className="mt-3 leading-7">
            Built from IRS publications and form instructions — public sources, linked to
            irs.gov. Search by topic, form, or question; open an entry at the desk while a
            return is in progress. This is a reference, not a substitute for the publication
            itself on a novel position.
          </p>
          <form onSubmit={(e) => void searchReference(e)} className="mt-5 flex flex-wrap gap-3">
            <input
              className="min-w-64 flex-1 rounded-lg border p-3"
              value={refQuery}
              onChange={(e) => setRefQuery(e.target.value)}
              placeholder="Try: schedule c mileage, dependents, premium tax credit, w-2 box 12…"
              aria-label="Search the desk reference"
            />
            <button className={button} disabled={busy === 'reference'}>
              {busy === 'reference' ? 'Searching…' : 'Search'}
            </button>
          </form>
          <div className="mt-5 grid gap-4">
            {(refResults ?? []).map((entry) => (
              <article key={entry.id} className="rounded-xl border p-5">
                <p className="text-sm font-bold text-[#073ca2]">{entry.citation}</p>
                <h3 className="mt-1 text-xl font-bold">{entry.title}</h3>
                <p className="mt-2 leading-7 text-slate-700">{entry.summary}</p>
                <p className="mt-2 text-sm text-slate-600">
                  Serves: {entry.forms.join(', ')}
                </p>
                <a
                  className="mt-2 inline-block font-bold underline"
                  href={entry.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Read it on irs.gov
                </a>
              </article>
            ))}
            {refResults !== null && refResults.length === 0 && (
              <p className="rounded-xl bg-slate-50 p-5">
                Nothing on the shelf matches that yet. Try a form number or a shorter phrase.
              </p>
            )}
            {refResults === null && <p role="status">Loading the shelf…</p>}
          </div>
        </section>
      )}
      {tab === 'claims' && (
        <section>
          <h2 className="text-3xl font-bold">Audit Defense claims</h2>
          <p className="mt-3 leading-7">
            Notice claims customers filed against returns enrolled in Audit Defense, for your
            offices. Work them in deadline order: received → in review → responded → closed.
          </p>
          <div className="mt-5 grid gap-4">
            {(claims ?? []).map((claim) => (
              <article key={claim.id} className="rounded-xl border p-5">
                <h3 className="text-xl font-bold">
                  {claim.notice_type.replaceAll('_', ' ')} · notice dated {claim.notice_date}
                </h3>
                <p className="mt-2 whitespace-pre-wrap break-words leading-7">
                  {claim.description}
                </p>
                <p className="mt-2 text-sm text-slate-600">
                  Filed {new Date(claim.created_at).toLocaleString()} · Status: {claim.status.replaceAll('_', ' ')}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {['received', 'in_review', 'responded', 'closed'].map((status) => (
                    <button
                      key={status}
                      className={
                        claim.status === status
                          ? button
                          : 'rounded-xl border px-4 py-2 font-bold'
                      }
                      disabled={busy === claim.id || claim.status === status}
                      onClick={() => void setClaimStatus(claim.id, status)}
                    >
                      {status.replaceAll('_', ' ')}
                    </button>
                  ))}
                </div>
              </article>
            ))}
            {claims !== null && claims.length === 0 && (
              <p className="rounded-xl bg-slate-50 p-5">No Audit Defense claims filed yet.</p>
            )}
            {claims === null && <p role="status">Loading claims…</p>}
          </div>
        </section>
      )}
    </div>
  );
}
