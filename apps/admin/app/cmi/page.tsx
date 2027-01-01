import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import CmiRecordsPanel from './CmiRecordsPanel';

export const dynamic = 'force-dynamic';
export const revalidate = 60;
export const metadata: Metadata = {
  robots: { index: false },
  title: 'CMI Program Dashboard | Admin',
  description:
    'Choice Medical Institute CNA program — enrollment, attendance, clinicals, and certificates.',
};

const STATUS_LABELS: Record<string, string> = {
  enrolled: 'Enrolled',
  training: 'In Training',
  clinical: 'Clinical',
  completed: 'Completed',
  withdrawn: 'Withdrawn',
  revoked: 'Revoked',
};

const STATUS_COLORS: Record<string, string> = {
  enrolled: 'bg-blue-100 text-blue-800',
  training: 'bg-amber-100 text-amber-800',
  clinical: 'bg-purple-100 text-purple-800',
  completed: 'bg-green-100 text-green-800',
  withdrawn: 'bg-slate-100 text-slate-600',
  revoked: 'bg-red-100 text-red-700',
};

export default async function CMIDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string }>;
}) {
  const params = await searchParams;
  // Auth — admin layout handles redirect, but double-check role here
  const supabase = await createClient();
  const db = (await requireAdminClient()) || supabase;

  if (!supabase) redirect('/login?redirect=/cmi');

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;


  // Guard against null user
  if (!user) redirect('/login');
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).single();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    redirect('/');
  }

  // Fetch CMI students with linked application data.
  // applications.revoked_at is the authoritative revocation signal —
  // cmi_students.status = 'withdrawn' alone is not sufficient because
  // a student can withdraw voluntarily without being revoked.
  const { data: students, error } = await db
    .from('cmi_students')
    .select(
      `
      id,
      user_id,
      cohort,
      status,
      enrolled_at,
      completed_at,
      application_id,
      applications (
        first_name,
        last_name,
        email,
        phone,
        program_slug,
        revoked_at,
        revoked_by
      )
    `,
    )
    .order('enrolled_at', { ascending: false });

  // Summary counts — revoked is a derived state, not a cmi_students.status value
  const counts = (students ?? []).reduce<Record<string, number>>((acc, s) => {
    const app = Array.isArray(s.applications) ? s.applications[0] : s.applications;
    const effectiveStatus = (app as { revoked_at?: string | null } | null)?.revoked_at
      ? 'revoked'
      : s.status;
    acc[effectiveStatus] = (acc[effectiveStatus] ?? 0) + 1;
    return acc;
  }, {});

  const studentOptions = (students ?? []).map((s) => {
    const app = Array.isArray(s.applications) ? s.applications[0] : s.applications;
    const typedApp = app as { first_name?: string; last_name?: string } | null;
    const name = typedApp
      ? `${typedApp.first_name ?? ''} ${typedApp.last_name ?? ''}`.trim()
      : '';
    return {
      id: s.id,
      name: name || (s.user_id?.slice(0, 8) ?? 'Student'),
      cohort: s.cohort,
    };
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-1">
          Partner Program
        </p>
        <h1 className="text-3xl font-bold text-slate-900">Choice Medical Institute (CMI)</h1>
        <p className="mt-1 text-slate-500">
          IDOH Approved CNA Program · Sponsored by ${PLATFORM_DEFAULTS.orgName}
        </p>
      </div>

      {/* Status summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-8">
        {Object.entries(STATUS_LABELS).map(([key, label]) => (
          <div key={key} className="rounded-xl border border-slate-200 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-slate-900">{counts[key] ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500">{label}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Failed to load student data. Apply migration{' '}
          <code className="font-mono">20260503000008_cmi_tables.sql</code> in Supabase Dashboard.
        </div>
      )}

      {/* Student table */}
      <div className="rounded-2xl border border-slate-200 overflow-hidden">
        <div className="bg-slate-50 border-b border-slate-200 px-6 py-4 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900">Students ({students?.length ?? 0})</h2>
          <span className="text-xs text-slate-500">
            Routed from CNA applications via approve-cna
          </span>
        </div>

        {!students?.length ? (
          <div className="px-6 py-12 text-center text-slate-500">
            No CMI students yet. Approve a CNA application to enroll the first student.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Student</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Cohort</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Status</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Enrolled</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {students.map((s) => {
                const app = Array.isArray(s.applications) ? s.applications[0] : s.applications;
                const typedApp = app as {
                  first_name?: string;
                  last_name?: string;
                  email?: string;
                  revoked_at?: string | null;
                  revoked_by?: string | null;
                } | null;
                const name = typedApp
                  ? `${typedApp.first_name ?? ''} ${typedApp.last_name ?? ''}`.trim()
                  : (s.user_id?.slice(0, 8) ?? '—');
                const email = typedApp?.email ?? '—';
                const enrolledDate = new Date(s.enrolled_at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                });
                // Revoked is derived from applications.revoked_at, not cmi_students.status
                const effectiveStatus = typedApp?.revoked_at ? 'revoked' : s.status;
                const isRevoked = effectiveStatus === 'revoked';

                return (
                  <tr
                    key={s.id}
                    className={`hover:bg-slate-50 transition-colors ${isRevoked ? 'opacity-60' : ''}`}
                  >
                    <td className="px-6 py-4">
                      <p className="font-medium text-slate-900">{name}</p>
                      <p className="text-xs text-slate-500">{email}</p>
                    </td>
                    <td className="px-6 py-4 text-slate-700">
                      {s.cohort ?? <span className="text-slate-400">Unassigned</span>}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLORS[effectiveStatus] ?? 'bg-slate-100 text-slate-600'}`}
                      >
                        {STATUS_LABELS[effectiveStatus] ?? effectiveStatus}
                      </span>
                      {isRevoked && typedApp?.revoked_at && (
                        <p className="mt-0.5 text-xs text-red-500">
                          {new Date(typedApp.revoked_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </p>
                      )}
                    </td>
                    <td className="px-6 py-4 text-slate-600">{enrolledDate}</td>
                    <td className="px-6 py-4">
                      <Link
                        href={`/cmi?student=${s.id}#records`}
                        className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2"
                      >
                        View records
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <CmiRecordsPanel
        students={studentOptions}
        initialStudentId={params.student}
      />
    </div>
  );
}
