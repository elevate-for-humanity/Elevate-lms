'use client';
import { useEffect, useState } from 'react';
const endpoint = '/api/testing/certification';
export default function CertificationConsole() {
  const [data, setData] = useState<any>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(page = 1) {
    const response = await fetch(`${endpoint}?page=${page}`, { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load certification operations');
    setData(result.data);
  }
  useEffect(() => {
    load(1).catch((e) => setMessage(e.message));
  }, []);
  async function action(payload: any) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Operation failed');
      if (result.data?.attemptId)
        setMessage(
          `Exam ready. Candidate link: https://lms.elevateforhumanity.org/exams/native/${result.data.attemptId}`,
        );
      else setMessage('Saved successfully.');
      await load(data?.page || 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  }
  const approved =
    data?.authority?.status === 'approved' && !!data?.authority?.approval_verified_at;
  const field = 'mt-1 block w-full rounded border p-2';
  const siteOptions = (
    <>
      <option value="">Select reviewed site</option>
      {data?.sites
        ?.filter((s: any) => s.status === 'ready')
        .map((s: any) => (
          <option key={s.id} value={s.id}>
            {s.name} — {s.address}
          </option>
        ))}
    </>
  );
  return (
    <div className="mt-6 space-y-6">
      {message && (
        <p role="status" className="break-words rounded-xl border bg-blue-50 p-4">
          {message}
        </p>
      )}
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">EPA authorization</h2>
        <p className="mt-2">
          {data
            ? approved
              ? 'Independent EPA certification approval recorded.'
              : 'Independent EPA certification approval pending. Official exam delivery and credential issuance are unavailable until approval is recorded.'
            : 'Loading authorization…'}
        </p>
        <p className="mt-2 text-sm text-slate-600">
          Existing ESCO and Mainstream testing remains available through Exam sessions.
        </p>
      </section>
      {data?.canManage && (
        <section className="rounded-xl border p-5 space-y-5">
          <h2 className="text-xl font-bold">Site readiness and operating evidence</h2>
          <p>
            One candidate per site. Enter references to actual measured plans, dated photos,
            permitted testing use and sightline checks. Approval and official bank access remain
            pending until EPA authorizes them.
          </p>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              action({
                action: 'configure-site',
                siteName: f.get('siteName'),
                siteAddress: f.get('siteAddress'),
                evidenceKey: f.get('evidenceKey'),
                ready: f.get('ready') === 'on',
              });
            }}
          >
            <label>
              Actual site name
              <input name="siteName" required className={field} />
            </label>
            <label>
              Actual address
              <input name="siteAddress" required className={field} />
            </label>
            <label>
              F2 readiness evidence reference
              <input name="evidenceKey" className={field} />
            </label>
            <label>
              <input name="ready" type="checkbox" /> I reviewed the actual readiness evidence
            </label>
            <button disabled={busy} className="rounded border p-3">
              Record site
            </button>
          </form>
          <h3 className="font-bold">Independent bank review</h3>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              action({
                action: 'review-bank',
                bankVersion: f.get('version'),
                evidenceKey: f.get('evidenceKey'),
                activate: f.get('decision') === 'activate',
              });
            }}
          >
            <label>
              Received bank version
              <input name="version" required className={field} />
            </label>
            <label>
              Independent source, choices/key and topic review evidence
              <input name="evidenceKey" required className={field} />
            </label>
            <label>
              Decision
              <select name="decision" className={field}>
                <option value="retire">Retire version</option>
                <option value="activate">Activate reviewed version</option>
              </select>
            </label>
            <button disabled={busy || !approved} className="rounded border p-3">
              Record independent review
            </button>
          </form>
          <h3 className="font-bold">Actual delivery and replacement records</h3>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              action({
                action: 'record-delivery',
                attemptId: f.get('attempt'),
                kind: f.get('kind'),
                evidenceKey: f.get('evidenceKey'),
                deliveredAt: new Date(String(f.get('deliveredAt'))).toISOString(),
                reason: f.get('reason'),
              });
            }}
          >
            <label>
              Attempt ID
              <input name="attempt" required className={field} />
            </label>
            <label>
              Document
              <select name="kind" className={field}>
                <option value="results">Results</option>
                <option value="card">Card</option>
                <option value="replacement">Replacement</option>
              </select>
            </label>
            <label>
              Actual delivery time
              <input name="deliveredAt" type="datetime-local" required className={field} />
            </label>
            <label>
              Delivery evidence reference
              <input name="evidenceKey" required className={field} />
            </label>
            <label>
              Replacement identity-verification evidence and reason
              <input name="reason" className={field} />
            </label>
            <button disabled={busy} className="rounded border p-3">
              Record actual delivery
            </button>
          </form>
        </section>
      )}
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">Registered proctors</h2>
        <ul className="my-3 space-y-2">
          {data?.proctors?.map((p: any) => (
            <li key={p.id}>
              {p.site_name} — {p.status}
            </li>
          ))}
        </ul>
        {data?.canManage && (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              action({
                action: 'register-proctor',
                userEmail: f.get('userEmail'),
                siteId: f.get('siteId'),
                trainingEvidenceKey: f.get('trainingEvidenceKey'),
                conflictEvidenceKey: f.get('conflictEvidenceKey'),
                status: f.get('status'),
              });
            }}
          >
            <label>
              Proctor email
              <input
                name="userEmail"
                type="email"
                required
                className="mt-1 block w-full rounded border p-2"
              />
            </label>
            <label>
              Reviewed site
              <select name="siteId" required className={field}>
                {siteOptions}
              </select>
            </label>
            <label>
              Training and witnessed mock evidence
              <input name="trainingEvidenceKey" required className={field} />
            </label>
            <label>
              Confidentiality and conflict review evidence
              <input name="conflictEvidenceKey" required className={field} />
            </label>
            <label>
              Status
              <select name="status" className="mt-1 block w-full rounded border p-2">
                <option value="pending">Pending</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </label>
            <button disabled={busy} className="rounded bg-blue-700 px-4 py-2 font-bold text-white">
              Save proctor
            </button>
          </form>
        )}
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">Authorized question banks</h2>
        <ul className="my-3">
          {data?.banks?.map((b: any) => (
            <li key={`${b.bank_version}-${b.section}`}>
              {b.bank_version} — {b.status}
            </li>
          ))}
        </ul>
        <p className="my-3 text-sm">
          Official bank imports require EPA approval. Practice questions are kept separate. Import
          format: sourceReference, section, topic, prompt, choices, correctIndex. Receipt does not
          activate a bank; a different reviewer must approve its topic blueprint.
        </p>
        {data?.canManage && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try {
                const file = f.get('bank') as File;
                await action({
                  action: 'import-bank',
                  bankVersion: f.get('version'),
                  questions: JSON.parse(await file.text()),
                  manifest: JSON.parse(String(f.get('manifest'))),
                });
              } catch {
                setMessage('Select a valid JSON question-bank file.');
              }
            }}
          >
            <label className="block">
              Bank version
              <input name="version" required className="ml-3 rounded border p-2" />
            </label>
            <label className="block">
              Custody manifest JSON (sourceReference, receivedAt, custodyEvidenceKey, blueprint)
              <textarea name="manifest" required className={field} />
            </label>
            <input
              name="bank"
              type="file"
              accept="application/json,.json"
              required
              disabled={!approved}
            />
            <button
              disabled={busy || !approved}
              className="ml-3 rounded bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50"
            >
              Import official bank
            </button>
          </form>
        )}
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">Start an official exam</h2>
        <p className="my-3 text-sm">
          First create an Other-provider session named “Elevate EPA 608”, check in the candidate and
          verify photo ID in Exam sessions. Only the assigned registered proctor can start the exam.
        </p>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            action({
              action: 'start',
              sessionId: f.get('session'),
              siteId: f.get('siteId'),
              examType: f.get('type'),
              bankVersion: f.get('version'),
              address: f.get('address'),
              city: f.get('city'),
            });
          }}
        >
          <label>
            Checked-in candidate
            <select name="session" required className="mt-1 block w-full rounded border p-2">
              <option value="">Select a candidate</option>
              {data?.sessions?.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.student_name} — {s.proctor_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reviewed site
            <select name="siteId" required className={field}>
              {siteOptions}
            </select>
          </label>
          <label>
            Bank version
            <input name="version" required className="mt-1 block w-full rounded border p-2" />
          </label>
          <label>
            Exam
            <select name="type" className="mt-1 block w-full rounded border p-2">
              <option value="universal">Universal</option>
              <option value="type_i">Type I</option>
              <option value="type_ii">Type II</option>
              <option value="type_iii">Type III</option>
            </select>
          </label>
          <label>
            Candidate address
            <input name="address" required className="mt-1 block w-full rounded border p-2" />
          </label>
          <label>
            Candidate city
            <input name="city" required className="mt-1 block w-full rounded border p-2" />
          </label>
          <button
            disabled={busy || !approved}
            className="rounded bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50"
          >
            Start exam
          </button>
        </form>
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">Interruptions and independent review</h2>
        <form
          className="mt-3 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const decision = f.get('decision');
            action({
              action: decision === 'interrupt' ? 'interrupt' : 'resolve-interruption',
              attemptId: f.get('attempt'),
              reason: f.get('reason'),
              resume: decision === 'resume',
            });
          }}
        >
          <label>
            Attempt ID
            <input name="attempt" required className={field} />
          </label>
          <label>
            Factual reason and custody/timing review evidence
            <textarea name="reason" required className={field} />
          </label>
          <label>
            Action
            <select name="decision" className={field}>
              <option value="interrupt">Place interruption hold (assigned proctor)</option>
              {data?.canManage && (
                <>
                  <option value="void">Invalidate; arrange new attempt</option>
                  <option value="resume">Resume within original time (independent reviewer)</option>
                </>
              )}
            </select>
          </label>
          <button disabled={busy} className="rounded border p-3">
            Record interruption decision
          </button>
        </form>
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-bold">Results and certificates</h2>
        {data?.canManage && (
          <div className="my-3 flex flex-wrap gap-4">
            <button
              disabled={busy}
              onClick={() => action({ action: 'finalize-expired' })}
              className="rounded border p-3"
            >
              Finalize expired saved attempts
            </button>
            <a className="underline p-3" href={`${endpoint}?report=records`}>
              Export complete permanent records
            </a>
          </div>
        )}
        <p className="text-sm">
          Review outstanding deliveries at least weekly. Deliver results and eligible cards within
          30 days; a review hold does not extend the deadline. Record actual delivery evidence
          below.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Exam</th>
                <th>Result</th>
                <th>Certificate</th>
              </tr>
            </thead>
            <tbody>
              {data?.attempts?.map((a: any) => (
                <tr className="border-t" key={a.id}>
                  <td className="py-3">{a.candidate_name}</td>
                  <td>
                    {a.exam_type}
                    <p className="text-sm">
                      Delivery due:{' '}
                      {a.due_at
                        ? new Date(a.due_at).toLocaleDateString()
                        : 'Readiness review required'}
                    </p>
                    <p
                      className={
                        a.due_at && Date.parse(a.due_at) - Date.now() < 7 * 86400000
                          ? 'font-bold text-red-700'
                          : 'text-sm'
                      }
                    >
                      Recorded deliveries:{' '}
                      {(a.epa_delivery_records || []).map((d: any) => d.kind).join(', ') || 'None'}
                    </p>
                    {a.interrupted_at && <p>Interrupted — independent review required</p>}
                  </td>
                  <td>{!a.submitted_at ? 'In progress' : a.passed ? 'Passed' : 'Failed'}</td>
                  <td>
                    {a.certificate_number ? (
                      <a
                        className="text-blue-700 underline"
                        href={`/api/testing/certification/card?attemptId=${a.id}`}
                      >
                        Download card
                      </a>
                    ) : (
                      <button
                        disabled={busy || !approved || !a.passed || !data?.canManage}
                        onClick={() => action({ action: 'issue', attemptId: a.id })}
                        className="rounded border px-3 py-2 disabled:opacity-50"
                      >
                        Issue certificate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <nav className="flex gap-4" aria-label="Attempt pages">
        <button
          disabled={!data || data.page <= 1}
          onClick={() => load(data.page - 1).catch((e) => setMessage(e.message))}
        >
          Previous
        </button>
        <span>Page {data?.page || 1}</span>
        <button
          disabled={!data?.hasMore}
          onClick={() => load(data.page + 1).catch((e) => setMessage(e.message))}
        >
          Next
        </button>
      </nav>
      {data?.canManage && (
        <section className="rounded-xl border p-5">
          <h2 className="text-xl font-bold">Six-month EPA activity report</h2>
          <form action={endpoint} className="mt-3 flex flex-wrap gap-3">
            <input name="report" value="epa" type="hidden" />
            <label>
              Year
              <input
                name="year"
                type="number"
                min="2000"
                max="2200"
                defaultValue={new Date().getFullYear()}
                className="ml-2 w-24 rounded border p-2"
              />
            </label>
            <label>
              Period
              <select name="half" className="ml-2 rounded border p-2">
                <option value="1">January–June</option>
                <option value="2">July–December</option>
              </select>
            </label>
            <button className="rounded bg-blue-700 px-4 py-2 font-bold text-white">
              Download report
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
