'use client';

import { useCallback, useEffect, useState } from 'react';
import { WEEKDAY_LABELS } from '@/lib/program-holder/instructor-schedule';

interface Schedule {
  lecture_weekday: number;
  lecture_time: string;
  lecture_duration_minutes: number;
  lecture_mode: 'live' | 'recorded';
  qa_weekday: number;
  qa_time: string;
  qa_duration_minutes: number;
  qa_location: string | null;
  checkin_weekday: number;
  review_weekday: number;
  timezone: string;
  notes: string | null;
}

interface ChecklistItem {
  key: string;
  label: string;
  detail: string;
  done: boolean;
  doneAt: string | null;
  note: string | null;
}

interface Checklist {
  weekStart: string;
  items: ChecklistItem[];
  total: number;
  doneCount: number;
  complete: boolean;
}

// No pre-filled days or times (owner ruling, Dec 24, 2026): the system
// never assigns class times — a holder's schedule is empty until the
// holder personally chooses every day and time. Weekday -1 is the
// unchosen sentinel; the server validation rejects it, so a schedule
// cannot be saved until each day and time was actually picked.
const EMPTY_FORM = {
  lectureWeekday: -1,
  lectureTime: '',
  lectureDurationMinutes: 60,
  lectureMode: 'live',
  qaWeekday: -1,
  qaTime: '',
  qaDurationMinutes: 60,
  qaLocation: '',
  checkinWeekday: -1,
  reviewWeekday: -1,
  timezone: 'America/Indiana/Indianapolis',
  notes: '',
};

function mondayOf(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}

function shiftWeek(weekStart: string, weeks: number): string {
  const d = new Date(`${weekStart}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + weeks * 7);
  return d.toISOString().slice(0, 10);
}

function formFromSchedule(schedule: Schedule) {
  return {
    lectureWeekday: schedule.lecture_weekday,
    lectureTime: String(schedule.lecture_time).slice(0, 5),
    lectureDurationMinutes: schedule.lecture_duration_minutes,
    lectureMode: schedule.lecture_mode,
    qaWeekday: schedule.qa_weekday,
    qaTime: String(schedule.qa_time).slice(0, 5),
    qaDurationMinutes: schedule.qa_duration_minutes,
    qaLocation: schedule.qa_location || '',
    checkinWeekday: schedule.checkin_weekday,
    reviewWeekday: schedule.review_weekday,
    timezone: schedule.timezone,
    notes: schedule.notes || '',
  };
}

const inputClass =
  'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const labelClass = 'block text-sm font-bold text-slate-800';

function WeekdaySelect({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <select
      id={id}
      className={inputClass}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      <option value={-1} disabled>
        Choose a day
      </option>
      {WEEKDAY_LABELS.map((label, index) => (
        <option key={label} value={index}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function InstructorScheduleTools({ readOnly = false }: { readOnly?: boolean }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [hasSchedule, setHasSchedule] = useState(false);
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (week: string) => {
    setError(null);
    try {
      const response = await fetch(
        `/api/program-holder/schedule?week=${encodeURIComponent(week)}`,
        { cache: 'no-store' },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to load your schedule.');
      if (data.schedule) {
        setForm(formFromSchedule(data.schedule));
        setHasSchedule(true);
      }
      setChecklist(data.checklist ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load your schedule.');
    }
  }, []);

  useEffect(() => {
    void load(weekStart);
  }, [load, weekStart]);

  async function saveSchedule(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch('/api/program-holder/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          lectureDurationMinutes: Number(form.lectureDurationMinutes),
          qaDurationMinutes: Number(form.qaDurationMinutes),
          qaLocation: form.qaLocation || null,
          notes: form.notes || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to save your schedule.');
      setHasSchedule(true);
      if (data.checklist) setChecklist(data.checklist);
      setStatus('Schedule saved. Your students can now see these class times in their dashboard.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save your schedule.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleItem(item: ChecklistItem) {
    if (readOnly) return;
    setError(null);
    try {
      const response = await fetch('/api/program-holder/schedule/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekStart, itemKey: item.key, done: !item.done }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to update the checklist.');
      setChecklist(data.checklist ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update the checklist.');
    }
  }

  const set = (patch: Partial<typeof EMPTY_FORM>) => setForm((prev) => ({ ...prev, ...patch }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl font-black text-slate-950">Weekly Schedule &amp; Checklist</h1>
      <p className="mt-2 max-w-3xl text-slate-700">
        Set the weekly rhythm your students can count on — one lecture, one live Q&amp;A, one
        personal check-in email to every student, and one progress review, every week. Your
        students see these class times in their own dashboard. Check off each requirement as you
        complete it; Elevate can see the week&apos;s completion here.
      </p>
      {readOnly && (
        <p role="status" className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 font-bold text-blue-900">
          You are viewing this schedule read-only.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-300 bg-red-50 p-4 font-bold text-red-900">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-4 font-bold text-emerald-900">
          {status}
        </p>
      )}

      <form onSubmit={saveSchedule} className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-black text-slate-950">Your weekly schedule</h2>
        {!hasSchedule && (
          <p className="mt-1 text-sm text-slate-600">
            You have not posted a schedule yet. Nothing is pre-filled: choose the days and
            times you can keep every week, then save. Your schedule stays empty until you
            set it — that is expected.
          </p>
        )}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <fieldset className="rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-bold text-slate-900">Weekly lecture</legend>
            <label className={labelClass} htmlFor="lecture-weekday">Day</label>
            <WeekdaySelect id="lecture-weekday" value={form.lectureWeekday} disabled={readOnly}
              onChange={(value) => set({ lectureWeekday: value })} />
            <label className={`${labelClass} mt-3`} htmlFor="lecture-time">Time</label>
            <input id="lecture-time" type="time" className={inputClass} value={form.lectureTime}
              disabled={readOnly} onChange={(event) => set({ lectureTime: event.target.value })} />
            <label className={`${labelClass} mt-3`} htmlFor="lecture-duration">Length (minutes)</label>
            <input id="lecture-duration" type="number" min={15} max={240} step={5} className={inputClass}
              value={form.lectureDurationMinutes} disabled={readOnly}
              onChange={(event) => set({ lectureDurationMinutes: Number(event.target.value) })} />
            <label className={`${labelClass} mt-3`} htmlFor="lecture-mode">Format</label>
            <select id="lecture-mode" className={inputClass} value={form.lectureMode} disabled={readOnly}
              onChange={(event) => set({ lectureMode: event.target.value })}>
              <option value="live">Live</option>
              <option value="recorded">Recorded and posted</option>
            </select>
          </fieldset>

          <fieldset className="rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-bold text-slate-900">Live Q&amp;A / office hour</legend>
            <label className={labelClass} htmlFor="qa-weekday">Day</label>
            <WeekdaySelect id="qa-weekday" value={form.qaWeekday} disabled={readOnly}
              onChange={(value) => set({ qaWeekday: value })} />
            <label className={`${labelClass} mt-3`} htmlFor="qa-time">Time</label>
            <input id="qa-time" type="time" className={inputClass} value={form.qaTime}
              disabled={readOnly} onChange={(event) => set({ qaTime: event.target.value })} />
            <label className={`${labelClass} mt-3`} htmlFor="qa-duration">Length (minutes)</label>
            <input id="qa-duration" type="number" min={15} max={240} step={5} className={inputClass}
              value={form.qaDurationMinutes} disabled={readOnly}
              onChange={(event) => set({ qaDurationMinutes: Number(event.target.value) })} />
            <label className={`${labelClass} mt-3`} htmlFor="qa-location">Where students join</label>
            <input id="qa-location" type="text" className={inputClass} value={form.qaLocation}
              disabled={readOnly} placeholder="In person at our office, or the video meeting link"
              onChange={(event) => set({ qaLocation: event.target.value })} />
          </fieldset>

          <fieldset className="rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-bold text-slate-900">Student check-ins &amp; progress review</legend>
            <label className={labelClass} htmlFor="checkin-weekday">Personal check-in email day</label>
            <WeekdaySelect id="checkin-weekday" value={form.checkinWeekday} disabled={readOnly}
              onChange={(value) => set({ checkinWeekday: value })} />
            <p className="mt-1 text-sm text-slate-600">
              Every student gets a personal email from you on this day, every week. Send it from
              Students or Office Messages — the portal keeps the record.
            </p>
            <label className={`${labelClass} mt-3`} htmlFor="review-weekday">Progress review day</label>
            <WeekdaySelect id="review-weekday" value={form.reviewWeekday} disabled={readOnly}
              onChange={(value) => set({ reviewWeekday: value })} />
            <p className="mt-1 text-sm text-slate-600">
              The day you review every student&apos;s lesson and workbook progress and reach out to
              anyone who is stuck.
            </p>
          </fieldset>

          <fieldset className="rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-bold text-slate-900">Notes for your students</legend>
            <label className={labelClass} htmlFor="schedule-notes">Anything else students should know</label>
            <textarea id="schedule-notes" className={`${inputClass} min-h-28`} value={form.notes}
              disabled={readOnly} maxLength={1000}
              placeholder="Example: If you miss the Q&A, email me and I will send the recap."
              onChange={(event) => set({ notes: event.target.value })} />
          </fieldset>
        </div>
        {!readOnly && (
          <button type="submit" disabled={saving}
            className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-blue-800 px-5 font-bold text-white disabled:opacity-60">
            {saving ? 'Saving…' : 'Save weekly schedule'}
          </button>
        )}
      </form>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5" aria-label="Weekly teaching checklist">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-black text-slate-950">
            Weekly checklist — week of {weekStart}
          </h2>
          <div className="flex items-center gap-2">
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 font-bold"
              onClick={() => setWeekStart((week) => shiftWeek(week, -1))}>
              ← Previous week
            </button>
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 font-bold"
              onClick={() => setWeekStart(mondayOf(new Date()))}>
              This week
            </button>
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 font-bold"
              onClick={() => setWeekStart((week) => shiftWeek(week, 1))}>
              Next week →
            </button>
          </div>
        </div>
        {checklist ? (
          <>
            <p className="mt-2 font-bold text-slate-800" role="status">
              {checklist.complete
                ? 'All weekly requirements complete. Thank you — your students felt it this week.'
                : `${checklist.doneCount} of ${checklist.total} requirements complete this week.`}
            </p>
            <ul className="mt-4 space-y-3">
              {checklist.items.map((item) => (
                <li key={item.key} className="flex items-start gap-3 rounded-xl border border-slate-200 p-4">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5"
                    checked={item.done}
                    disabled={readOnly}
                    onChange={() => void toggleItem(item)}
                    aria-label={item.label}
                  />
                  <div>
                    <p className="font-bold text-slate-900">{item.label}</p>
                    <p className="text-sm text-slate-600">{item.detail}</p>
                    {item.done && item.doneAt && (
                      <p className="text-xs font-bold text-emerald-800">
                        Done {new Date(item.doneAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-3 text-slate-600">Loading this week&apos;s checklist…</p>
        )}
      </section>
    </div>
  );
}
