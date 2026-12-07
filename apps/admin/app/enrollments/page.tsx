import { Metadata } from 'next';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/require-role';
import {
  directoryEnrollmentState,
  isDirectoryActiveEnrollment,
} from '@/lib/admin/student-directory-enrollments';
import { isTestOrAuditProfile } from '@/lib/admin/operational-profile-query';
import { TrendingUp, Users, CheckCircle, AlertTriangle, Clock } from 'lucide-react';
import Link from 'next/link';
import { AdminPageShell, AdminFilterBar } from '@/components/admin/AdminPageShell';
import EnrollmentManagementClient from './EnrollmentManagementClient';
import AutomatedEnrollmentWorkflow from '@/components/AutomatedEnrollmentWorkflow';
import PendingAccessPanel from './PendingAccessPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Enrollments | Admin',
};

export default async function AdminEnrollmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ program?: string; status?: string }>;
}) {
  await requireRole(['admin', 'staff']);
  const params = await searchParams;
  const programFilter = params.program && params.program !== 'all' ? params.program : '';
  const statusFilter = params.status && params.status !== 'all' ? params.status : '';
  const db = await requireAdminClient();

  // Students who completed onboarding but haven't been granted LMS access yet
  const { data: pendingAccess } = await db
    .from('program_enrollments')
    .select('id, user_id, program_slug, enrolled_at, payment_status, amount_paid_cents')
    .is('access_granted_at', null)
    .in('enrollment_state', ['onboarding', 'documents_complete', 'orientation_complete'])
    .order('enrolled_at', { ascending: true });

  // Enrich with profile data
  const pendingWithProfiles = await Promise.all(
    (pendingAccess || []).map(async (e: any) => {
      const { data: p } = await db
        .from('profiles')
        .select('full_name, email, onboarding_completed')
        .eq('id', e.user_id)
        .maybeSingle();
      return { ...e, profile: p };
    }),
  );

  // Build the filter from the real enrollment population rather than a hard-coded program list.
  const { data: programRows } = await db
    .from('program_enrollments')
    .select('program_slug')
    .not('program_slug', 'is', null)
    .order('program_slug');
  const programOptions = [...new Set((programRows ?? []).map((row: any) => String(row.program_slug || '').trim()).filter(Boolean))];

  // Dec 7, 2026: this fetch was unpaginated, so PostgREST silently capped
  // the list (~1,000 rows) while the dashboard paginates the same table —
  // the two pages counted different populations and contradicted each other.
  // Paginate fully, then apply the dashboard's own predicates and QA
  // exclusion so both surfaces agree by construction.
  const rawEnrollmentRows: any[] = [];
  {
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      let pageQuery = db
        .from('program_enrollments')
        .select('*, course:courses(id, title)')
        .order('enrolled_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (programFilter) pageQuery = pageQuery.eq('program_slug', programFilter);
      if (statusFilter) pageQuery = pageQuery.eq('enrollment_state', statusFilter);
      const { data: pageRows, error: pageError } = await pageQuery;
      if (pageError) {
        console.error('[Enrollments] query failed:', pageError.message);
        break;
      }
      rawEnrollmentRows.push(...(pageRows ?? []));
      if (!pageRows || pageRows.length < pageSize) break;
    }
  }
  const rawEnrollments = rawEnrollmentRows.filter((row: any) => !isTestOrAuditProfile(row));

  // Supporting data — degrade gracefully if unavailable
  const { data: users } = await db
    .from('profiles')
    .select('id, full_name, email')
    .order('full_name');

  // Hydrate student profiles separately (user_id → auth.users, no FK to profiles)
  const enrollUserIds = [
    ...new Set((rawEnrollments ?? []).map((e: any) => e.user_id).filter(Boolean)),
  ];
  const enrollProfileMap = Object.fromEntries(
    (users ?? []).filter((p: any) => enrollUserIds.includes(p.id)).map((p: any) => [p.id, p]),
  );
  const enrollments = (rawEnrollments ?? []).map((e: any) => ({
    ...e,
    student: enrollProfileMap[e.user_id] ?? null,
  }));
  const { data: coursesRaw } = await db
    .from('courses')
    .select('id, title')
    .eq('is_active', true)
    .order('title');
  const { data: cohortsRaw } = await db
    .from('cohorts')
    .select('id, name, code, status')
    .eq('status', 'active')
    .order('name');

  const allEnrollments = enrollments;
  // Stats use the dashboard's shared state predicates (directoryEnrollmentState
  // / isDirectoryActiveEnrollment) over the same non-revoked, QA-excluded
  // population the dashboard counts — previously this page counted
  // status==='active' only on a capped, unfiltered fetch.
  const countableEnrollments = allEnrollments.filter((e: any) => !e.revoked_at);
  const stats = {
    total: countableEnrollments.length,
    active: countableEnrollments.filter((e: any) => isDirectoryActiveEnrollment(e)).length,
    completed: countableEnrollments.filter(
      (e: any) => directoryEnrollmentState(e) === 'completed',
    ).length,
    atRisk: countableEnrollments.filter((e: any) => e.at_risk).length,
    pending: countableEnrollments.filter((e: any) =>
      ['applied', 'onboarding', 'orientation_complete', 'documents_complete'].includes(
        directoryEnrollmentState(e) ?? '',
      ),
    ).length,
  };

  return (
    <AdminPageShell
      title="Enrollments"
      description="Manage student program enrollments, approvals, and progress."
      breadcrumbs={[{ label: 'Admin', href: '/dashboard' }, { label: 'Enrollments' }]}
      stats={[
        { label: 'Total', value: stats.total, icon: Users, color: 'slate' },
        { label: 'Active', value: stats.active, icon: TrendingUp, color: 'green' },
        {
          label: 'Pending',
          value: stats.pending,
          icon: Clock,
          color: 'amber',
          alert: stats.pending > 0,
        },
        { label: 'Completed', value: stats.completed, icon: CheckCircle, color: 'blue' },
        {
          label: 'At Risk',
          value: stats.atRisk,
          icon: AlertTriangle,
          color: 'red',
          alert: stats.atRisk > 0,
        },
      ]}
    >
      <Link href="/enrollments/school-invoices" className="mb-4 inline-block text-blue-700 underline">School invoice orders</Link>
      <AdminFilterBar>
        <form method="GET" className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Program</label>
            <select
              name="program"
              defaultValue={programFilter || 'all'}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-brand-blue-500 focus:outline-none"
            >
              <option value="all">All Programs</option>
              {programOptions.map((slug) => (
                <option key={slug} value={slug}>
                  {slug.split('-').map((word) => word ? word[0].toUpperCase() + word.slice(1) : '').join(' ')}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
            <select
              name="status"
              defaultValue={statusFilter || 'all'}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-brand-blue-500 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="applied">Applied</option>
              <option value="onboarding">Onboarding</option>
              <option value="documents_complete">Documents Complete</option>
              <option value="orientation_complete">Orientation Complete</option>
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors"
          >
            Filter
          </button>
          <Link
            href="/enrollments"
            className="px-4 py-2 bg-slate-100 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-200 transition-colors"
          >
            Clear
          </Link>
          <Link
            href="/applications"
            className="px-4 py-2 bg-brand-blue-50 text-brand-blue-700 text-sm font-semibold rounded-lg hover:bg-brand-blue-100 transition-colors"
          >
            Review Applications
          </Link>
        </form>
      </AdminFilterBar>

      {pendingWithProfiles.length > 0 && (
        <div className="mb-8">
          <PendingAccessPanel enrollments={pendingWithProfiles} />
        </div>
      )}

      <div className="mb-6">
        <AutomatedEnrollmentWorkflow showStats={false} />
      </div>
      <EnrollmentManagementClient
        initialEnrollments={allEnrollments}
        users={users || []}
        courses={(coursesRaw || []).map((c: any) => ({ id: c.id, title: c.title }))}
        cohorts={cohortsRaw || []}
        stats={stats}
      />
    </AdminPageShell>
  );
}
