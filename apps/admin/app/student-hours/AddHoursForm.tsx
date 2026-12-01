'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock3, Plus } from 'lucide-react';

const inputClass =
  'mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900';
const labelClass = 'block text-sm font-semibold text-slate-700';

/**
 * Manual hours entry for the /student-hours page.
 *
 * Posts a single student-reported shift to POST /api/admin/hours/backfill.
 * Hours come only from the admin's entry — the API invents none, computes
 * hours from the exact clock-in/out times, and 409s when hours are already
 * recorded for that apprentice + program + work date.
 */
export default function AddHoursForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [programSlug, setProgramSlug] = useState('');
  const [workDate, setWorkDate] = useState('');
  const [clockIn, setClockIn] = useState('');
  const [clockOut, setClockOut] = useState('');
  const [source, setSource] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDates, setErrorDates] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setErrorDates([]);
    setNotice(null);

    const studentEmail = email.trim();
    const studentPhone = phone.trim();
    if (!studentEmail && !studentPhone) {
      setError('Enter the student’s email or phone number.');
      return;
    }
    if (!workDate || !clockIn || !clockOut) {
      setError('Work date, clock-in, and clock-out are all required.');
      return;
    }
    if (clockOut <= clockIn) {
      setError('Clock-out must be after clock-in.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/admin/hours/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student: studentEmail ? { email: studentEmail } : { phone: studentPhone },
          ...(programSlug.trim() ? { program_slug: programSlug.trim() } : {}),
          ...(source.trim() ? { source: source.trim() } : {}),
          entries: [
            {
              work_date: workDate,
              clock_in: clockIn,
              clock_out: clockOut,
              ...(notes.trim() ? { notes: notes.trim() } : {}),
            },
          ],
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (Array.isArray(result.existing_work_dates) && result.existing_work_dates.length) {
          setErrorDates(result.existing_work_dates);
        }
        throw new Error(result.error || 'Could not record hours');
      }
      const inserted = Array.isArray(result.inserted) ? result.inserted : [];
      const dates = inserted.map((row: { work_date: string }) => row.work_date).join(', ');
      setNotice(
        `Recorded ${result.hours_total ?? ''} hours${dates ? ` for ${dates}` : ''}. The entry is verified with its source note.`,
      );
      setWorkDate('');
      setClockIn('');
      setClockOut('');
      setNotes('');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record hours');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Add hours">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 font-semibold text-slate-900">
            <Clock3 className="h-4 w-4" />
            Add hours
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Record student-reported hours an admin verifies after the fact — for example when the
            student could not sign in to the timeclock. Hours are never invented; only what you
            enter here is recorded.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          {open ? 'Close form' : 'Add hours'}
        </button>
      </div>

      {open && (
        <form onSubmit={submit} className="space-y-4 border-t border-slate-100 px-5 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelClass}>
              Student email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="student@example.com"
                autoComplete="email"
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              Student phone
              <span className="block text-xs font-normal text-slate-500">
                Either email or phone — email wins when both are given.
              </span>
              <input
                type="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="(317) 555-0100"
                autoComplete="tel"
                className={inputClass}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelClass}>
              Program slug (optional)
              <span className="block text-xs font-normal text-slate-500">
                Leave blank to use the apprentice record’s program.
              </span>
              <input
                type="text"
                value={programSlug}
                onChange={(event) => setProgramSlug(event.target.value)}
                placeholder="barber-apprenticeship"
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              Source
              <span className="block text-xs font-normal text-slate-500">
                Where the hours were reported from; saved in the entry’s provenance note.
              </span>
              <input
                type="text"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                placeholder="Student-reported via text to Elizabeth, 2026-12-01"
                maxLength={500}
                className={inputClass}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className={labelClass}>
              Work date
              <input
                type="date"
                value={workDate}
                onChange={(event) => setWorkDate(event.target.value)}
                required
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              Clock-in
              <input
                type="time"
                value={clockIn}
                onChange={(event) => setClockIn(event.target.value)}
                required
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              Clock-out
              <input
                type="time"
                value={clockOut}
                onChange={(event) => setClockOut(event.target.value)}
                required
                className={inputClass}
              />
            </label>
          </div>

          <label className={labelClass}>
            Notes (optional)
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="Anything the admin should record about this shift."
              className={inputClass}
            />
          </label>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <p className="font-semibold">{error}</p>
              {errorDates.length > 0 && (
                <p className="mt-1">
                  Already recorded for: {errorDates.join(', ')}. A backfill never duplicates an
                  existing shift.
                </p>
              )}
            </div>
          )}
          {notice && (
            <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              {notice}
            </p>
          )}

          <div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              {busy ? 'Recording…' : 'Record hours'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
