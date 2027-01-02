'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

export type CmiStudentOption = { id: string; name: string; cohort: string | null };

type TabKey = 'attendance' | 'progress' | 'scores' | 'seat-time' | 'outcomes';

const TABS: { key: TabKey; label: string; endpoint: string }[] = [
  { key: 'attendance', label: 'Attendance', endpoint: '/api/cmi/attendance' },
  { key: 'progress', label: 'Progress', endpoint: '/api/cmi/progress' },
  { key: 'scores', label: 'Quiz Scores', endpoint: '/api/cmi/scores' },
  { key: 'seat-time', label: 'Seat Time', endpoint: '/api/cmi/seat-time' },
  { key: 'outcomes', label: 'Outcomes', endpoint: '/api/cmi/outcomes' },
];

type Row = Record<string, unknown>;

type Enrollment = {
  id: string;
  status: string;
  programs?: { name?: string } | null;
  courses?: { title?: string } | null;
};

function studentName(row: Row, students: CmiStudentOption[]): string {
  const joined = row.cmi_students as { cohort?: string | null } | undefined;
  const match = students.find((s) => s.id === row.student_id);
  if (match) return match.name;
  return joined?.cohort ? `Student (${joined.cohort})` : 'Student';
}

function fmtDate(value: unknown): string {
  if (!value) return '—';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtMinutes(seconds: unknown): string {
  const n = Number(seconds ?? 0);
  if (!Number.isFinite(n)) return '—';
  if (n < 60) return `${n}s`;
  const mins = Math.round(n / 60);
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

const inputCls =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none';
const labelCls = 'block text-xs font-medium text-slate-600 mb-1';

export default function CmiRecordsPanel({
  students,
  initialStudentId,
}: {
  students: CmiStudentOption[];
  initialStudentId?: string;
}) {
  const [tab, setTab] = useState<TabKey>('attendance');
  const [studentId, setStudentId] = useState<string>(initialStudentId ?? '');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);

  // Form state (shared across tabs; each tab uses the fields it needs)
  const [formStudentId, setFormStudentId] = useState<string>(initialStudentId ?? '');
  const [enrollmentId, setEnrollmentId] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [present, setPresent] = useState(true);
  const [totalLessons, setTotalLessons] = useState('');
  const [completedLessons, setCompletedLessons] = useState('');
  const [overallPct, setOverallPct] = useState('');
  const [totalSeatTime, setTotalSeatTime] = useState('');
  const [lessonId, setLessonId] = useState('');
  const [quizId, setQuizId] = useState('');
  const [scoreRaw, setScoreRaw] = useState('');
  const [scorePct, setScorePct] = useState('');
  const [passed, setPassed] = useState(false);
  const [timeSpentSecs, setTimeSpentSecs] = useState('');
  const [minutesSpent, setMinutesSpent] = useState('');
  const [outcomeType, setOutcomeType] = useState('credential_earned');
  const [outcomeValue, setOutcomeValue] = useState('');
  const [credentialId, setCredentialId] = useState('');
  const [placedJob, setPlacedJob] = useState(false);
  const [jobTitle, setJobTitle] = useState('');
  const [employer, setEmployer] = useState('');
  const [wages, setWages] = useState('');
  const [saving, setSaving] = useState(false);

  const endpoint = useMemo(() => TABS.find((t) => t.key === tab)!.endpoint, [tab]);

  const loadRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = studentId ? `?student_id=${encodeURIComponent(studentId)}` : '';
      const res = await fetch(`${endpoint}${qs}`);
      if (!res.ok) throw new Error(`Load failed (${res.status})`);
      const data = await res.json();
      setRows(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Load failed');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [endpoint, studentId]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  // Enrollments for the form's student (progress / scores / seat-time need one)
  useEffect(() => {
    if (!formStudentId) {
      setEnrollments([]);
      setEnrollmentId('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/cmi/enrollments?student_id=${encodeURIComponent(formStudentId)}`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled || !Array.isArray(data)) return;
        setEnrollments(data);
        setEnrollmentId((prev) =>
          data.some((e: Enrollment) => e.id === prev) ? prev : (data[0]?.id ?? ''),
        );
      } catch {
        /* enrollment picker stays empty; forms that need one will say so */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [formStudentId]);

  const needsEnrollment = tab === 'progress' || tab === 'scores' || tab === 'seat-time';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!formStudentId) {
      setError('Choose a student first.');
      return;
    }
    if (needsEnrollment && !enrollmentId) {
      setError('That student has no CMI enrollment on record — enroll them before recording this.');
      return;
    }
    let body: Row = {};
    if (tab === 'attendance') {
      body = { student_id: formStudentId, date, present };
    } else if (tab === 'progress') {
      body = {
        student_id: formStudentId,
        enrollment_id: enrollmentId,
        total_lessons: totalLessons === '' ? undefined : Number(totalLessons),
        completed_lessons: completedLessons === '' ? undefined : Number(completedLessons),
        overall_pct: overallPct === '' ? undefined : Number(overallPct),
        total_seat_time: totalSeatTime === '' ? undefined : Number(totalSeatTime),
      };
    } else if (tab === 'scores') {
      body = {
        student_id: formStudentId,
        enrollment_id: enrollmentId,
        lesson_id: lessonId || undefined,
        quiz_id: quizId || undefined,
        score_raw: scoreRaw === '' ? undefined : Number(scoreRaw),
        score_pct: scorePct === '' ? undefined : Number(scorePct),
        passed,
        time_spent_secs: timeSpentSecs === '' ? undefined : Number(timeSpentSecs),
      };
    } else if (tab === 'seat-time') {
      body = {
        student_id: formStudentId,
        enrollment_id: enrollmentId,
        lesson_id: lessonId || undefined,
        seconds_spent: minutesSpent === '' ? 0 : Math.round(Number(minutesSpent) * 60),
      };
    } else if (tab === 'outcomes') {
      body = {
        student_id: formStudentId,
        enrollment_id: enrollmentId || undefined,
        outcome_type: outcomeType,
        outcome_value: outcomeValue || undefined,
        credential_id: credentialId || undefined,
        placed_job: placedJob,
        job_title: placedJob ? jobTitle || undefined : undefined,
        employer: placedJob ? employer || undefined : undefined,
        wages: placedJob && wages !== '' ? Number(wages) : undefined,
      };
    }
    setSaving(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || `Save failed (${res.status})`);
      setNotice('Record saved.');
      if (studentId && studentId !== formStudentId) setStudentId(formStudentId);
      await loadRows();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  function renderRows() {
    if (loading) return <p className="px-6 py-8 text-sm text-slate-500">Loading…</p>;
    if (!rows.length)
      return <p className="px-6 py-8 text-sm text-slate-500">No records yet for this view.</p>;
    if (tab === 'attendance') {
      return (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Date</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Present</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={String(r.id)}>
                <td className="px-6 py-3">{fmtDate(r.date)}</td>
                <td className="px-6 py-3">{studentName(r, students)}</td>
                <td className="px-6 py-3">{r.present ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    if (tab === 'progress') {
      return (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Program / Course</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Lessons</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Overall %</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Seat Time</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Last Activity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const enr = r.cmi_enrollments as
                | { programs?: { name?: string } | null; courses?: { title?: string } | null }
                | undefined;
              return (
                <tr key={String(r.id)}>
                  <td className="px-6 py-3">{studentName(r, students)}</td>
                  <td className="px-6 py-3">
                    {enr?.programs?.name ?? enr?.courses?.title ?? '—'}
                  </td>
                  <td className="px-6 py-3">
                    {String(r.completed_lessons ?? 0)} / {String(r.total_lessons ?? 0)}
                  </td>
                  <td className="px-6 py-3">{String(r.overall_pct ?? 0)}%</td>
                  <td className="px-6 py-3">{fmtMinutes(r.total_seat_time)}</td>
                  <td className="px-6 py-3">{fmtDate(r.last_activity)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      );
    }
    if (tab === 'scores') {
      return (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Taken</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Lesson</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Score</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Passed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const lesson = r.lessons as { title?: string } | undefined;
              return (
                <tr key={String(r.id)}>
                  <td className="px-6 py-3">{fmtDate(r.taken_at)}</td>
                  <td className="px-6 py-3">{studentName(r, students)}</td>
                  <td className="px-6 py-3">{lesson?.title ?? '—'}</td>
                  <td className="px-6 py-3">
                    {r.score_pct != null ? `${String(r.score_pct)}%` : String(r.score_raw ?? '—')}
                  </td>
                  <td className="px-6 py-3">{r.passed ? 'Yes' : 'No'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      );
    }
    if (tab === 'seat-time') {
      return (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Date</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Lesson</th>
              <th className="px-6 py-3 text-left font-medium text-slate-600">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const lesson = r.lessons as { title?: string } | undefined;
              return (
                <tr key={String(r.id)}>
                  <td className="px-6 py-3">{fmtDate(r.date)}</td>
                  <td className="px-6 py-3">{studentName(r, students)}</td>
                  <td className="px-6 py-3">{lesson?.title ?? '—'}</td>
                  <td className="px-6 py-3">{fmtMinutes(r.seconds_spent)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      );
    }
    return (
      <table className="w-full text-sm">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th className="px-6 py-3 text-left font-medium text-slate-600">Recorded</th>
            <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
            <th className="px-6 py-3 text-left font-medium text-slate-600">Outcome</th>
            <th className="px-6 py-3 text-left font-medium text-slate-600">Detail</th>
            <th className="px-6 py-3 text-left font-medium text-slate-600">Placement</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={String(r.id)}>
              <td className="px-6 py-3">{fmtDate(r.created_at)}</td>
              <td className="px-6 py-3">{studentName(r, students)}</td>
              <td className="px-6 py-3">{String(r.outcome_type ?? '—')}</td>
              <td className="px-6 py-3">{String(r.outcome_value ?? '—')}</td>
              <td className="px-6 py-3">
                {r.placed_job
                  ? `${String(r.job_title ?? 'Placed')}${r.employer ? ` · ${String(r.employer)}` : ''}${r.wages != null ? ` · $${String(r.wages)}` : ''}`
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div id="records" className="mt-10 rounded-2xl border border-slate-200 overflow-hidden">
      <div className="bg-slate-50 border-b border-slate-200 px-6 py-4">
        <h2 className="font-semibold text-slate-900">Student Records</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Attendance, progress, quiz scores, seat time, and outcomes — read and recorded here.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-6 pt-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium ${
              tab === t.key
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-xs text-slate-600">
          Show
          <select
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
          >
            <option value="">All students</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="mx-6 mt-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          {notice}
        </div>
      )}

      <div className="overflow-x-auto">{renderRows()}</div>

      <form onSubmit={submit} className="border-t border-slate-200 bg-slate-50 px-6 py-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">
          Record {TABS.find((t) => t.key === tab)!.label.toLowerCase()}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls}>Student</label>
            <select
              className={inputCls}
              value={formStudentId}
              onChange={(e) => setFormStudentId(e.target.value)}
              required
            >
              <option value="">Choose a student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.cohort ? ` (${s.cohort})` : ''}
                </option>
              ))}
            </select>
          </div>

          {needsEnrollment && (
            <div>
              <label className={labelCls}>Enrollment</label>
              <select
                className={inputCls}
                value={enrollmentId}
                onChange={(e) => setEnrollmentId(e.target.value)}
              >
                {!enrollments.length && <option value="">No enrollments found</option>}
                {enrollments.map((en) => (
                  <option key={en.id} value={en.id}>
                    {en.programs?.name ?? en.courses?.title ?? 'Enrollment'} · {en.status}
                  </option>
                ))}
              </select>
            </div>
          )}

          {tab === 'attendance' && (
            <>
              <div>
                <label className={labelCls}>Date</label>
                <input
                  type="date"
                  className={inputCls}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>
              <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={present}
                  onChange={(e) => setPresent(e.target.checked)}
                />
                Present
              </label>
            </>
          )}

          {tab === 'progress' && (
            <>
              <div>
                <label className={labelCls}>Total lessons</label>
                <input type="number" min="0" className={inputCls} value={totalLessons} onChange={(e) => setTotalLessons(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Completed lessons</label>
                <input type="number" min="0" className={inputCls} value={completedLessons} onChange={(e) => setCompletedLessons(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Overall %</label>
                <input type="number" min="0" max="100" step="0.01" className={inputCls} value={overallPct} onChange={(e) => setOverallPct(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Total seat time (seconds)</label>
                <input type="number" min="0" className={inputCls} value={totalSeatTime} onChange={(e) => setTotalSeatTime(e.target.value)} />
              </div>
            </>
          )}

          {tab === 'scores' && (
            <>
              <div>
                <label className={labelCls}>Lesson ID (optional)</label>
                <input className={inputCls} value={lessonId} onChange={(e) => setLessonId(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Quiz ID (optional)</label>
                <input className={inputCls} value={quizId} onChange={(e) => setQuizId(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Score (raw)</label>
                <input type="number" min="0" step="0.01" className={inputCls} value={scoreRaw} onChange={(e) => setScoreRaw(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Score %</label>
                <input type="number" min="0" max="100" step="0.01" className={inputCls} value={scorePct} onChange={(e) => setScorePct(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Time spent (seconds)</label>
                <input type="number" min="0" className={inputCls} value={timeSpentSecs} onChange={(e) => setTimeSpentSecs(e.target.value)} />
              </div>
              <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
                <input type="checkbox" checked={passed} onChange={(e) => setPassed(e.target.checked)} />
                Passed
              </label>
            </>
          )}

          {tab === 'seat-time' && (
            <>
              <div>
                <label className={labelCls}>Lesson ID (optional)</label>
                <input className={inputCls} value={lessonId} onChange={(e) => setLessonId(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Minutes spent</label>
                <input type="number" min="0" step="0.1" className={inputCls} value={minutesSpent} onChange={(e) => setMinutesSpent(e.target.value)} />
              </div>
            </>
          )}

          {tab === 'outcomes' && (
            <>
              <div>
                <label className={labelCls}>Outcome type</label>
                <select className={inputCls} value={outcomeType} onChange={(e) => setOutcomeType(e.target.value)}>
                  <option value="credential_earned">Credential earned</option>
                  <option value="placed_job">Job placement</option>
                  <option value="completed">Program completed</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Outcome value / note</label>
                <input className={inputCls} value={outcomeValue} onChange={(e) => setOutcomeValue(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Credential ID (optional)</label>
                <input className={inputCls} value={credentialId} onChange={(e) => setCredentialId(e.target.value)} />
              </div>
              <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
                <input type="checkbox" checked={placedJob} onChange={(e) => setPlacedJob(e.target.checked)} />
                Placed in a job
              </label>
              {placedJob && (
                <>
                  <div>
                    <label className={labelCls}>Job title</label>
                    <input className={inputCls} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelCls}>Employer</label>
                    <input className={inputCls} value={employer} onChange={(e) => setEmployer(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelCls}>Wages ($/hr)</label>
                    <input type="number" min="0" step="0.01" className={inputCls} value={wages} onChange={(e) => setWages(e.target.value)} />
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save record'}
        </button>
      </form>
    </div>
  );
}
