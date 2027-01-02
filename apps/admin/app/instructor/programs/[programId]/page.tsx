import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Program Details | Instructor Portal',
  robots: { index: false, follow: false },
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '\u2014';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}
function fieldLabel(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
function RecordFields({ record }: { record: Record<string, unknown> }) {
  const entries = Object.entries(record);
  return (
    <dl className="mt-6 grid gap-6 rounded-xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt className="text-sm font-medium text-slate-600">{fieldLabel(key)}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-slate-950">{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function InstructorProgramDetailPage({ params }: { params: Promise<{ programId: string }> }) {
  const { programId } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['instructor', 'admin'].includes(profile.role)) {
    redirect('/');
  }
  const { data: program } = await supabase
    .from('programs')
    .select('*')
    .eq('id', programId)
    .maybeSingle();
  if (!program) notFound();
  const [enrollmentsRes, assignmentsRes] = await Promise.all([
    supabase
      .from('program_enrollments')
      .select('*')
      .eq('program_id', programId)
      .in('status', ['active', 'enrolled', 'completed'])
      .order('enrolled_at', { ascending: false })
      .limit(100),
    supabase.from('program_instructors').select('*').eq('program_id', programId),
  ]);
  const enrollments = enrollmentsRes.data ?? [];
  const assignments = assignmentsRes.data ?? [];
  const record = program as Record<string, unknown>;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link href="/instructor/programs" className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
        Back to My Programs
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-950">{String(record.title ?? record.name ?? 'Program')}</h1>
      <p className="mt-2 text-sm text-slate-600">Program {programId} · {enrollments.length} enrollments</p>
      <RecordFields record={record} />
      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-950">Instructor Assignments</h2>
        {assignments.length === 0 ? (
          <p className="mt-3 text-slate-600">No instructor assignments recorded for this program.</p>
        ) : (
          assignments.map((assignment: Record<string, unknown>) => (
            <RecordFields key={String(assignment.id ?? assignment.instructor_id)} record={assignment} />
          ))
        )}
      </section>
      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-950">Enrollments</h2>
        {enrollments.length === 0 ? (
          <p className="mt-3 text-slate-600">No enrollments recorded for this program.</p>
        ) : (
          enrollments.map((enrollment: Record<string, unknown>) => (
            <RecordFields key={String(enrollment.id)} record={enrollment} />
          ))
        )}
      </section>
      <p className="mt-6">
        <Link href={`/instructor/programs/${programId}/announcements`} className="font-semibold text-blue-700 hover:underline">
          Program announcements
        </Link>
      </p>
    </main>
  );
}
