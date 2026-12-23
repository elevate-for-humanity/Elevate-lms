import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
import { getEmployerRecord } from '@/lib/employer/employer-context';
import { Metadata } from 'next';
import Image from 'next/image';
import { Clock, CheckCircle, XCircle, TrendingUp } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { HoursReviewQueue } from './HoursReviewQueue';

export const metadata: Metadata = {
  title: 'Hours Review | Employer Portal',
  description:
    "Review hours logged by apprentices placed with your company. Hours are approved by each apprentice's host shop.",
};

export const dynamic = 'force-dynamic';

export default async function EmployerHoursPage() {
  const { user, effectiveRoles } = await requireRole(['employer', 'admin', 'sponsor']);
  const supabase = await createClient();

  // Stats must describe THIS employer's apprentices — the same employer-side
  // scope the review queue below uses (/api/employer/hours): apprentices
  // linked through apprentices.employer_id and job_placements. An employer
  // and a host shop are two different things, so host-shop linkage never
  // scopes this page. Admins keep the platform-wide view.
  const isAdmin = effectiveRoles.includes('admin') || effectiveRoles.includes('super_admin');

  let pendingCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let totalApprovedHours = 0;

  if (isAdmin) {
    const { count: pending } = await supabase
      .from('hour_entries')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending');
    const { count: approved } = await supabase
      .from('hour_entries')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'approved');
    const { count: rejected } = await supabase
      .from('hour_entries')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'rejected');
    const { data: approvedHoursData } = await supabase
      .from('hour_entries')
      .select('hours_claimed, accepted_hours')
      .eq('status', 'approved');

    pendingCount = pending || 0;
    approvedCount = approved || 0;
    rejectedCount = rejected || 0;
    totalApprovedHours = (approvedHoursData || []).reduce(
      (sum, h) => sum + (Number(h.accepted_hours) || Number(h.hours_claimed) || 0),
      0,
    );
  } else {
    const employer = await getEmployerRecord(supabase, user.id);
    if (employer) {
      // The guarded SECURITY DEFINER reader enforces the employer scope in
      // the database; with no apprentices linked to this employer yet it
      // returns zeros and the cards stay honestly empty.
      const { data: statsRows } = await supabase.rpc('employer_hours_review_stats', {
        p_employer_id: employer.id,
      });
      const stats = (statsRows ?? [])[0];
      pendingCount = Number(stats?.pending_count ?? 0);
      approvedCount = Number(stats?.approved_count ?? 0);
      rejectedCount = Number(stats?.rejected_count ?? 0);
      totalApprovedHours = Number(stats?.total_approved_hours ?? 0);
    }
  }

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
          <p className="text-slate-700 mt-1">
            Hours logged by apprentices placed with your company. Approving hours is the host
            shop&apos;s job — where the apprentice trains — so this page is for review.
          </p>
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

        {/* Review Queue */}
        <HoursReviewQueue />
      </div>
    </div>
  );
}
