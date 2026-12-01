import { assertAdminDataAvailable } from '@/lib/admin/authorized-data-client';
import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';
import { loadAllEnrollmentRows } from '@/lib/analytics/report-integrity.mjs';
import { BookOpen, Users, Award, TrendingUp, ChevronRight, ArrowRight } from 'lucide-react';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Program Analytics | Admin',
};

export default async function ProgramAnalyticsPage() {
  await requireRole(['admin']);
  const db = await requireAdminClient();

  const [
    totalProgramsRes,
    activeProgramsRes,
    totalEnrollmentsRes,
    completedEnrollmentsRes,
    certsRes,
    programsRes,
  ] = await Promise.all([
    db.from('programs').select('id', { count: 'exact', head: true }),
    db.from('programs').select('id', { count: 'exact', head: true }).eq('is_active', true),
    db.from('program_enrollments').select('id', { count: 'exact', head: true }),
    db
      .from('program_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'completed'),
    db.from('program_completion_certificates').select('id', { count: 'exact', head: true }),
    db
      .from('programs')
      .select('id, title, slug, category, is_active, credential_type, estimated_weeks, created_at')
      .order('created_at', { ascending: false })
      .limit(50),
  ]);
  assertAdminDataAvailable([totalProgramsRes, activeProgramsRes, totalEnrollmentsRes, completedEnrollmentsRes, certsRes, programsRes], 'Analytics data');

  const totalPrograms = totalProgramsRes.count ?? 0;
  const activePrograms = activeProgramsRes.count ?? 0;
  const totalEnrollments = totalEnrollmentsRes.count ?? 0;
  const completedEnroll = completedEnrollmentsRes.count ?? 0;
  const totalCerts = certsRes.count ?? 0;
  const programs = programsRes.data ?? [];

  // Per-program enrollment counts
  const { data: enrollCounts, error: enrollmentBreakdownError } = await loadAllEnrollmentRows(db);

  const enrollByProgram: Record<string, number> = {};
  for (const e of enrollCounts ?? []) {
    const pid = (e as any).program_id;
    if (pid) enrollByProgram[pid] = (enrollByProgram[pid] || 0) + 1;
  }

  const completionRate =
    totalEnrollments > 0 ? Math.round((completedEnroll / totalEnrollments) * 100) : 0;

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b border-slate-200 px-6 py-5">
        <nav className="flex items-center gap-1.5 text-xs text-slate-500 mb-3">
          <Link href="/dashboard" className="hover:text-slate-700">
            Admin
          </Link>
          <ChevronRight className="w-3 h-3" />
          <Link href="/analytics" className="hover:text-slate-700">
            Analytics
          </Link>
          <ChevronRight className="w-3 h-3" />
          <span className="text-slate-900 font-medium">Programs</span>
        </nav>
        <h1 className="text-2xl font-bold text-slate-900">Program Analytics</h1>
        <p className="text-sm text-slate-500 mt-1">
          Enrollment, completion, and credential outcomes by program
        </p>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {enrollmentBreakdownError && (
          <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-950">
            Per-program enrollment totals could not be loaded.
          </p>
        )}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Total Programs',
              value: totalPrograms,
              icon: BookOpen,
              color: 'text-brand-blue-600',
              bg: 'bg-brand-blue-50',
            },
            {
              label: 'Active Programs',
              value: activePrograms,
              icon: TrendingUp,
              color: 'text-green-600',
              bg: 'bg-green-50',
            },
            {
              label: 'Total Enrollments',
              value: totalEnrollments,
              icon: Users,
              color: 'text-purple-600',
              bg: 'bg-purple-50',
            },
            {
              label: 'Certificates',
              value: totalCerts,
              icon: Award,
              color: 'text-amber-600',
              bg: 'bg-amber-50',
            },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.label}
                className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5"
              >
                <div className={`w-9 h-9 rounded-xl ${s.bg} flex items-center justify-center mb-3`}>
                  <Icon className={`w-4 h-4 ${s.color}`} />
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums">{s.value}</p>
                <p className="text-xs text-slate-500 mt-1 font-medium">{s.label}</p>
              </div>
            );
          })}
        </div>

        {/* Completion rate bar */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-slate-900 text-sm">Overall Completion Rate</h2>
            <span className="text-lg font-bold text-slate-900">{completionRate}%</span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-3">
            <div
              className="bg-green-500 h-3 rounded-full"
              style={{ width: `${completionRate}%` }}
            />
          </div>
          <p className="text-xs text-slate-400 mt-2">
            {completedEnroll} of {totalEnrollments} enrollments completed
          </p>
        </div>

        {/* Programs table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-semibold text-slate-900 text-sm">Programs by Enrollment</h2>
            <Link
              href="/programs"
              className="text-xs font-semibold text-brand-blue-600 hover:underline flex items-center gap-1"
            >
              Manage <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50">
                {['Program', 'Category', 'Enrollments', 'Duration', 'Status'].map((h) => (
                  <th
                    key={h}
                    className="text-left py-3 px-5 text-[10px] font-bold uppercase tracking-widest text-slate-400"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {programs
                .sort(
                  (a: any, b: any) => (enrollByProgram[b.id] ?? 0) - (enrollByProgram[a.id] ?? 0),
                )
                .map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-5">
                      <Link
                        href={`/programs/${p.id}`}
                        className="font-semibold text-slate-900 hover:text-brand-blue-700"
                      >
                        {p.title ?? '—'}
                      </Link>
                      {p.credential_type && (
                        <p className="text-xs text-slate-400">{p.credential_type}</p>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-slate-500 text-xs capitalize">
                      {p.category ?? '—'}
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-slate-900 tabular-nums">
                      {enrollmentBreakdownError ? 'Unavailable' : (enrollByProgram[p.id] ?? 0)}
                    </td>
                    <td className="py-3.5 px-5 text-slate-500 text-xs">
                      {p.estimated_weeks ? `${p.estimated_weeks}w` : '—'}
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold ${p.is_active ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-500'}`}
                      >
                        {p.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
