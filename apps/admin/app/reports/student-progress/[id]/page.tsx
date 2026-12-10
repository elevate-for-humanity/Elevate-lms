import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { requireRole } from '@/lib/auth/require-role';
import { saveStudentProgressReport } from './actions';

export const dynamic = 'force-dynamic';

const statusLabels = {
  on_track: 'On Track',
  needs_support: 'Needs Support',
  completed: 'Completed',
} as const;

const errors = {
  invalid:
    'Check the enrollment and report fields. A completed report requires 100% progress and no remaining work.',
  unavailable:
    'The report could not be saved. Check the report history before trying again.',
  identity:
    'The student, program and preparer need names before this report can be saved.',
} as const;

const pageSize = 50;

function displayDate(value: string | null) {
  if (!value) return 'Not provided';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(value));
}

export default async function StudentProgressReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ report?: string; error?: string; page?: string }>;
}) {
  const auth = await requireRole(['admin', 'super_admin']);
  const [{ id }, { report: reportId, error: saveError, page }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (
    !z.string().uuid().safeParse(id).success ||
    (reportId && !z.string().uuid().safeParse(reportId).success)
  )
    notFound();

  const pageNumber = z.coerce.number().int().min(1).max(1_000_000).catch(1).parse(page);
  const firstReport = (pageNumber - 1) * pageSize;
  const db = await getAuthorizedAdminDataClient(auth);
  const [student, enrollments] = await Promise.all([
    db
      .from('profiles')
      .select('full_name,first_name,last_name')
      .eq('id', id)
      .maybeSingle(),
    db
      .from('program_enrollments')
      .select('id,program_id,program_slug,student_id,user_id,enrolled_at')
      .or('user_id.eq.' + id + ',student_id.eq.' + id)
      .order('enrolled_at', { ascending: false }),
  ]);
  if (student.error || enrollments.error)
    throw new Error('Student report records could not be loaded.');
  if (!student.data) notFound();

  const available = (enrollments.data ?? []).filter(
    (row) => (row.user_id ?? row.student_id) === id,
  );
  const programIds = [
    ...new Set(available.map((row) => row.program_id).filter(Boolean)),
  ];
  const [programs, history] = await Promise.all([
    programIds.length
      ? db.from('programs').select('id,title').in('id', programIds)
      : { data: [], error: null },
    reportId ? { data: [], error: null } : db
      .from('admin_student_progress_reports')
      .select('id,program_name,report_date,progress_percent')
      .eq('student_id', id)
      .order('report_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(firstReport, firstReport + pageSize),
  ]);
  if (programs.error)
    throw new Error('Student report programs could not be loaded.');
  const programNames = new Map(
    (programs.data ?? []).map((row) => [row.id, row.title]),
  );
  const report = reportId
    ? await db
        .from('admin_student_progress_reports')
        .select('*')
        .eq('id', reportId)
        .eq('student_id', id)
        .maybeSingle()
    : null;
  if (report?.error)
    throw new Error('The selected report could not be loaded.');
  if (reportId && !report?.data) notFound();
  const saved = report?.data;
  const path = '/reports/student-progress/' + id;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
  }).format(new Date());
  const name =
    student.data.full_name ||
    [student.data.first_name, student.data.last_name].filter(Boolean).join(' ');

  if (saved) {
    const status =
      statusLabels[saved.completion_status as keyof typeof statusLabels];
    const rows = [
      ...(saved.assessment_progress
        ? [['Course Assessments', saved.assessment_progress, 'Reported']]
        : []),
      ...(saved.remaining_work
        ? [['Remaining Work', saved.remaining_work, 'In Progress']]
        : []),
      ['Overall Program', saved.progress_percent + '% complete', status],
    ];
    return (
      <main className="px-4 pb-8">
        <nav className="mx-auto mb-4 max-w-[50rem] text-sm">
          <Link href={path}>Back to student reports</Link>
        </nav>
        <article className="admin-report-document border border-slate-200 shadow-sm print:border-0">
          <h1>Student Progress Report</h1>
          <dl>
            <div>
              <dt>Student: </dt>
              <dd>{saved.student_name}</dd>
            </div>
            <div>
              <dt>Program: </dt>
              <dd>{saved.program_name}</dd>
            </div>
            <div>
              <dt>Program ID: </dt>
              <dd>{saved.program_reference || 'Not provided'}</dd>
            </div>
            <div>
              <dt>Training Provider: </dt>
              <dd>Elevate for Humanity Career &amp; Technical Institute</dd>
            </div>
            <div>
              <dt>Enrollment Date: </dt>
              <dd>{displayDate(saved.enrollment_date)}</dd>
            </div>
            <div>
              <dt>Progress Report Date: </dt>
              <dd>{displayDate(saved.report_date)}</dd>
            </div>
          </dl>
          <h2>Program Progress</h2>
          <p>{saved.program_progress}</p>
          <table>
            <thead>
              <tr>
                <th scope="col">Training Component</th>
                <th scope="col">Progress</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([component, progress, state]) => (
                <tr key={component}>
                  <th scope="row">{component}</th>
                  <td>{progress}</td>
                  <td>{state}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Current Status</h2>
          <p>
            Program Progress: {status}
            <br />
            Final Course Grade: {saved.final_grade || 'Pending'}
            <br />
            Expected Completion Date:{' '}
            {displayDate(saved.expected_completion_date)}
          </p>
          {saved.instructor_comments && (
            <>
              <h2>Instructor Comments</h2>
              <p>{saved.instructor_comments}</p>
            </>
          )}
          <p>
            Prepared By:
            <br />
            {saved.prepared_by_name}
            <br />
            Elevate for Humanity Career &amp; Technical Institute
          </p>
        </article>
      </main>
    );
  }

  const field =
    'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-normal';
  const alert = errors[saveError as keyof typeof errors];
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 pb-10">
      <nav className="text-sm">
        <Link href={'/students/' + id}>Back to student profile</Link>
      </nav>
      <h1 className="text-2xl font-bold text-slate-950">
        Progress reports for {name}
      </h1>
      {alert && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-red-900">
          {alert}
        </p>
      )}
      {history.error ? (
        <p role="alert">Report history is temporarily unavailable.</p>
      ) : history.data?.length ? (
        <ul className="space-y-2">
          {history.data.slice(0, pageSize).map((row) => (
            <li key={row.id}>
              <Link
                className="text-blue-800 underline"
                href={path + '?report=' + row.id}
              >
                {displayDate(row.report_date)} · {row.program_name} ·{' '}
                {row.progress_percent}%
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>{pageNumber === 1 ? 'No saved progress reports.' : 'No reports on this page.'}</p>
      )}
      {!history.error && (pageNumber > 1 || (history.data?.length ?? 0) > pageSize) && (
        <nav aria-label="Report history pages" className="flex flex-wrap gap-4 text-sm">
          {pageNumber > 1 && (
            <Link href={path + '?page=' + (pageNumber - 1)}>Newer reports</Link>
          )}
          {(history.data?.length ?? 0) > pageSize && (
            <Link href={path + '?page=' + (pageNumber + 1)}>Older reports</Link>
          )}
        </nav>
      )}
      {available.length ? (
        <form
          action={saveStudentProgressReport}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <input type="hidden" name="request_id" value={randomUUID()} />
          <input type="hidden" name="student_id" value={id} />
          <h2 className="font-bold">New Student Progress Report</h2>
          <label className="block font-semibold">
            Enrollment
            <select className={field} name="enrollment_id" required>
              {available.map((row) => (
                <option key={row.id} value={row.id}>
                  {programNames.get(row.program_id) ||
                    row.program_slug ||
                    'Program'}{' '}
                  · enrolled {displayDate(row.enrolled_at)}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="font-semibold">
              Report date
              <input
                className={field}
                type="date"
                name="report_date"
                defaultValue={today}
                required
              />
            </label>
            <label className="font-semibold">
              Expected completion date
              <input
                className={field}
                type="date"
                name="expected_completion_date"
              />
            </label>
            <label className="font-semibold">
              Program completion (%)
              <input
                className={field}
                type="number"
                name="progress_percent"
                min="0"
                max="100"
                step=".01"
                required
              />
            </label>
            <label className="font-semibold">
              Progress status
              <select
                className={field}
                name="completion_status"
                defaultValue="on_track"
              >
                {Object.entries(statusLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block font-semibold">
            Program progress
            <textarea
              className={field}
              name="program_progress"
              rows={4}
              maxLength={5000}
              required
            />
          </label>
          <label className="block font-semibold">
            Remaining work
            <textarea
              className={field}
              name="remaining_work"
              maxLength={1500}
            />
          </label>
          <label className="block font-semibold">
            Assessment progress
            <textarea
              className={field}
              name="assessment_progress"
              maxLength={1500}
            />
          </label>
          <label className="block font-semibold">
            Final course grade
            <input className={field} name="final_grade" maxLength={200} />
          </label>
          <label className="block font-semibold">
            Instructor comments
            <textarea
              className={field}
              name="instructor_comments"
              rows={3}
              maxLength={5000}
            />
          </label>
          <button
            type="submit"
            className="rounded-md bg-blue-800 px-4 py-2 font-semibold text-white"
          >
            Save report
          </button>
        </form>
      ) : (
        <p>A program enrollment is required to create a report.</p>
      )}
    </main>
  );
}
