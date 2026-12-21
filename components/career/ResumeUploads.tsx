'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export function ResumeUploads() {
  const router = useRouter();
  const [hydrated,setHydrated] = useState(false);
  const [rows, setRows] = useState<{ id: string; file_name: string }[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    const response = await fetch('/api/learner/resumes');
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Unable to load resumes.');
    setRows(body.resumes);
  }
  useEffect(() => { setHydrated(true); void load().catch(error => setMessage(error.message)); }, []);
  return <section className="rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-xl font-bold">Upload an existing resume</h2>
    <p className="my-2 text-sm">PDF or Word, up to 10 MB. Uploading adds what is in your resume onto the resume below — it never erases what you already typed. No resume yet? Skip this and build a new one in the boxes below. Only you and authorized Elevate staff can access your file.</p>
    <form method="post" action="/api/learner/resumes" encType="multipart/form-data" aria-busy={!hydrated || busy} onSubmit={async event => {
      event.preventDefault(); if (!hydrated || busy) return; setBusy(true); setMessage('');
      const form = event.currentTarget;
      try {
        const response = await fetch('/api/learner/resumes', { method: 'POST', body: new FormData(form) });
        if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Sign in again and retry. Your resume upload has not been confirmed.');
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Upload failed.');
        form.reset(); await load(); setMessage(body.merged ? `Resume uploaded and added onto your resume below (${body.merged.skills} skills, ${body.merged.work_experience} jobs, ${body.merged.education} education, ${body.merged.certifications} certifications added). Review it, fix anything, then tap Save.` : 'Resume uploaded. PARIS could not read text from that file, so build your resume in the boxes below.'); router.refresh();
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Upload failed.'); }
      finally { setBusy(false); }
    }} className="flex flex-wrap items-center gap-3">
      <fieldset disabled={!hydrated || busy} className="flex flex-wrap items-center gap-3">
      <label className="min-w-0">Resume file<input required type="file" name="file" accept=".pdf,.doc,.docx" className="block w-full max-w-full text-sm" /></label>
      <button disabled={!hydrated || busy} className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50">{!hydrated ? 'Preparing upload…' : busy ? 'Uploading…' : 'Upload resume'}</button>
      </fieldset>
    </form>
    <p role="status" className="mt-3 text-sm">{message}</p>
    <ul className="mt-3 space-y-2">{rows.map(row => <li key={row.id}><a className="break-words font-bold text-blue-700 underline" href={`/api/learner/resumes/${row.id}`}>{row.file_name} — Download</a></li>)}</ul>
  </section>;
}
