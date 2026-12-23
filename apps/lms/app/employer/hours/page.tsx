import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
import { getEmployerRecord } from '@/lib/employer/employer-context';
import { Metadata } from 'next';
import Image from 'next/image';
import { Clock, CheckCircle, XCircle, TrendingUp } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { HoursApprovalQueue } from './HoursApprovalQueue';

export const metadata: Metadata = {
  title: 'Hours Review | Employer Portal',
  description: 'Review apprentice hours and open the canonical sponsor approval workflow.',
};

export const dynamic = 'force-dynamic';

export default async function EmployerHoursPage() {
  const { user, effectiveRoles } = await requireRole(['employer', 'admin', 'sponsor']);
  const supabase = await createClient();

  // Stats must describe THIS employer's apprentices — the same scope the
  // approval queue below uses (/api/employer/hours). Admins keep the
  // platform-wide view. Previously these counts were unscoped, so the cards
  // never matched the queue an employer actually sees.
  const isAdmin = effectiveRoles.includes('admin') || effectiveRoles.includes('super_admin');
  let studentIds: string[] | null = null; // null = platform scope (admin)
  if (!isAdmin) {
    const employer = await getEmployerRecord(supabase, user.id);
    if (employer) {
      const { data: apprentices } = await supabase
        .from('apprentices')
        .select('user_id')
        .eq('employer_id', employer.id)
        .eq('status', 'active');
      studentIds = (apprentices ?? []).map((row: any) => row.user_id).filter(Boolean);
    } else {
      studentIds = [];
    }
  }
  const scoped = <T,>(query: T): T => {
    if (studentIds === null) return query;
    return (query as any).in('user_id', studentIds.length ? studentIds : ['00000000-0000-0000-0000-000000000000']);
  };

  // Get stats from hour_entries
  const { count: pendingCount } = await scoped(
    supabase.from('hour_entries').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
  );

  const { count: approvedCount } = await scoped(
    supabase.from('hour_entries').select('*', { count: 'exact', head: true }).eq('status', 'approved'),
  );

  const { count: rejectedCount } = await scoped(
    supabase.from('hour_entries').select('*', { count: 'exact', head: true }).eq('status', 'rejected'),
  );

  // Total approved hours
  const { data: approvedHoursData } = await scoped(
    supabase.from('hour_entries').select('hours_claimed, accepted_hours').eq('status', 'approved'),
  );

  const totalApprovedHours = (approvedHoursData || []).reduce(
    (sum, h) => sum + (Number(h.accepted_hours) || Number(h.hours_claimed) || 0),
    0,
  );

  return (
    <div className="min-h-screen bg-white">
      <section className="relative h-[160px] sm:h-[220px] md:h-[280px] overflow-hidden">
        <Image
          src="/images/pages/employer-page-1.webp"
          alt="Employer hours management"
          fill
          sizes="100vw"
          className="object-cover"
          priority
        />
      </section>

      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[{ label: 'Employer', href: '/employer' }, { label: 'Hours Review' }]}
          />
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-slate-900">Hours Review</h1>
          <p className="text-slate-700 mt-1">Review pending ledger records and open canonical sponsor approval</p>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
          <div className="bg-white rounded-xl border p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-yellow-100 rounded-lg flex items-center justify-center">
                <Clock className="w-5 h-5 text-yellow-600" />
              </div>
              <div>
                <p className="text-2xl font-bold text-slate-900">{pendingCount || 0}</p>
                <p className="text-sm text-slate-700">Pending</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl border p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-brand-green-100 rounded-lg flex items-center justify-center">
                <CheckCircle className="w-5 h-5 text-brand-green-600" />
              </div>
              <div>
                <p className="text-2xl font-bold text-slate-900">{approvedCount || 0}</p>
                <p className="text-sm text-slate-700">Approved</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl border p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-brand-red-100 rounded-lg flex items-center justify-center">
                <XCircle className="w-5 h-5 text-brand-red-600" />
              </div>
              <div>
                <p className="text-2xl font-bold text-slate-900">{rejectedCount || 0}</p>
                <p className="text-sm text-slate-700">Rejected</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl border p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-brand-blue-100 rounded-lg flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-brand-blue-600" />
              </div>
              <div>
                <p className="text-2xl font-bold text-slate-900">{totalApprovedHours.toFixed(0)}</p>
                <p className="text-sm text-slate-700">Total Approved Hrs</p>
              </div>
            </div>
          </div>
        </div>

        {/* Approval Queue */}
        <HoursApprovalQueue />
      </div>
    </div>
  );
}
