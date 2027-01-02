import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireStaffPortalAccess } from '@/lib/staff-portal/access';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Student Details | Staff Portal',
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

export default async function StaffPortalStudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireStaffPortalAccess();
  const supabase = await createClient();
  const { data: student } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', id)
    .eq('role', 'student')
    .maybeSingle();
  if (!student) notFound();
  const { data: enrollments } = await supabase
    .from('program_enrollments')
    .select('*')
    .eq('user_id', id)
    .order('enrolled_at', { ascending: false });
  const record = student as Record<string, unknown>;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link href="/staff-portal/students" className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
        Back to Students
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-950">{String(record.full_name ?? record.email ?? 'Student')}</h1>
      <p className="mt-2 text-sm text-slate-600">Record {id}</p>
      <RecordFields record={record} />
      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-950">Enrollments</h2>
        {(enrollments ?? []).length === 0 ? (
          <p className="mt-3 text-slate-600">No enrollments recorded for this student.</p>
        ) : (
          (enrollments ?? []).map((enrollment: Record<string, unknown>) => (
            <RecordFields key={String(enrollment.id)} record={enrollment} />
          ))
        )}
      </section>
    </main>
  );
}
