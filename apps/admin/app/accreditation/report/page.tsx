import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import {
  Download,
  Calendar,
  AlertTriangle,
  Clock,
  ArrowLeft,
  CheckCircle2,
  Shield,
  FileText,
} from 'lucide-react';
import { DownloadReportButton } from './DownloadReportButton';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Accreditation Report | Admin',
  description: 'Accreditation compliance report with live data.',
};

async function getAccreditationData(supabase: any) {
  const [programs, courses, certificates, enrollments, completions] = await Promise.all([
    supabase.from('programs').select('id, title, status, created_at').eq('status', 'active'),
    supabase.from('lms_courses').select('id, course_name:title, is_active').eq('is_active', true),
    supabase.from('certificates').select('id, created_at, status'),
    supabase.from('program_enrollments').select('id, status, created_at'),
    supabase.from('completions').select('id, created_at'),
  ]);

  const totalPrograms = programs.data?.length ?? 0;
  const totalCourses = courses.data?.length ?? 0;
  const totalCerts = certificates.data?.length ?? 0;
  const totalEnrollments = enrollments.data?.length ?? 0;
  const totalCompletions = completions.data?.length ?? 0;
  const completionRate =
    totalEnrollments > 0 ? Math.round((totalCompletions / totalEnrollments) * 100) : 0;

  return {
    programs: programs.data ?? [],
    totalPrograms,
    totalCourses,
    totalCerts,
    totalEnrollments,
    totalCompletions,
    completionRate,
  };
}

export default async function AccreditationReportPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;


  // Guard against null user
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'staff'].includes(profile.role))
    redirect('/unauthorized');

  const data = await getAccreditationData(supabase);
  const now = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const metrics = [
    { label: 'Active Programs', value: data.totalPrograms, icon: Shield, color: 'brand-blue' },
    { label: 'Active Courses', value: data.totalCourses, icon: FileText, color: 'emerald' },
    { label: 'Certificates Issued', value: data.totalCerts, icon: CheckCircle2, color: 'purple' },
    { label: 'Completion Rate', value: `${data.completionRate}%`, icon: Clock, color: 'amber' },
    { label: 'Total Enrollments', value: data.totalEnrollments, icon: Calendar, color: 'teal' },
    {
      label: 'Total Completions',
      value: data.totalCompletions,
      icon: CheckCircle2,
      color: 'brand-green',
    },
  ];

  return (
    <div className="min-h-screen bg-white p-6">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto">
        <div className="mb-4">
          <Breadcrumbs
            items={[
              { label: 'Admin', href: '/dashboard' },
              { label: 'Accreditation', href: '/accreditation' },
              { label: 'Report' },
            ]}
          />
        </div>

        <div className="flex items-center justify-between mb-6">
          <div>
            <Link
              href="/accreditation"
              className="text-sm text-brand-blue-600 hover:text-brand-blue-700 flex items-center gap-1 mb-2"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Accreditation
            </Link>
            <h1 className="text-2xl font-bold text-slate-900">Accreditation Compliance Report</h1>
            <p className="text-sm text-slate-700 mt-1">Generated {now} from live platform data</p>
          </div>
          <DownloadReportButton />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
          {metrics.map((m) => (
            <div key={m.label} className="bg-white rounded-xl border border-slate-200 p-4">
              <m.icon className="w-5 h-5 text-slate-700 mb-2" />
              <div className="text-2xl font-bold text-slate-900">{m.value}</div>
              <div className="text-xs text-slate-700 mt-1">{m.label}</div>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mb-6">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="font-semibold text-slate-900">Active Programs</h2>
          </div>
          {data.programs.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-slate-700">
              No active programs found.
            </div>
          ) : (
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Program
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Created
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.programs.map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3 text-sm font-medium text-slate-900">
                      {p.title || p.name || 'Unnamed'}
                    </td>
                    <td className="px-6 py-3">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-brand-green-100 text-brand-green-700 font-medium">
                        {p.status}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-sm text-slate-700">
                      {p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {data.completionRate < 50 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <div className="font-medium text-amber-800">Low Completion Rate</div>
              <div className="text-sm text-amber-700 mt-1">
                Completion rate is {data.completionRate}%. Review at-risk students and retention
                strategies.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
