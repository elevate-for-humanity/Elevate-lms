import { APPLICATION_REVIEW_URL } from '@/lib/admin/application-filters';
// Server component — no client state needed.
// Surfaces operational alert categories that require admin action.

import Link from 'next/link';
import { AlertTriangle, Clock, DollarSign, Flag } from 'lucide-react';
import type { AdminDashboardData } from './types';

const ALERT_PREVIEW_LIMIT = 10;

interface AlertRowProps {
  label: string;
  href: string;
  detail?: string;
}

function AlertRow({ label, href, detail }: AlertRowProps) {
  return (
    <Link href={href} className="flex items-center justify-between px-5 py-3 hover:bg-amber-50 transition-colors group">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900 truncate">{label}</p>
        {detail && <p className="text-xs text-slate-500 mt-0.5">{detail}</p>}
      </div>
      <span className="text-xs text-amber-600 font-medium ml-4 shrink-0 group-hover:underline">Review →</span>
    </Link>
  );
}

interface AlertSectionProps {
  icon: React.ReactNode;
  title: string;
  count: number;
  viewAllHref: string;
  children: React.ReactNode;
}

function AlertSection({ icon, title, count, viewAllHref, children }: AlertSectionProps) {
  if (count === 0) return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-white overflow-hidden mb-4">
      <div className="flex items-center justify-between px-5 py-3 bg-amber-50 border-b border-amber-100">
        <div className="flex items-center gap-2">
          {icon}
          <span className="text-sm font-semibold text-amber-900">{title}</span>
          <span className="text-xs font-bold bg-amber-200 text-amber-800 rounded-full px-2 py-0.5">{count}</span>
        </div>
        <Link href={viewAllHref} className="text-xs text-amber-700 hover:underline font-medium">View all</Link>
      </div>
      <div className="divide-y divide-slate-50">{children}</div>
      {count > ALERT_PREVIEW_LIMIT && <p className="px-5 py-3 text-sm text-slate-600">Showing {ALERT_PREVIEW_LIMIT} of {count}. Use View all to review every record.</p>}
    </div>
  );
}

export function OperationalAlerts({ data }: { data: AdminDashboardData }) {
  const stalledApplications = Array.isArray(data.stalledApplications) ? data.stalledApplications : [];
  const noOutcomeEnrollments = Array.isArray(data.noOutcomeEnrollments) ? data.noOutcomeEnrollments : [];
  const missingFundingEnrollments = Array.isArray(data.missingFundingEnrollments) ? data.missingFundingEnrollments : [];
  const openComplianceAlerts: any[] = Array.isArray(data.complianceAlerts) ? data.complianceAlerts : [];
  const staleLeads = Array.isArray(data.staleLeads) ? data.staleLeads : [];
  const totalAlerts = staleLeads.length + stalledApplications.length + noOutcomeEnrollments.length + missingFundingEnrollments.length + openComplianceAlerts.length;

  const complete = data.sourceAvailability?.operationalAlerts === true;
  if (totalAlerts === 0 && !complete) {
    return <div role="status" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">Operational alert checks are incomplete. Open <Link href="/system-health" className="font-bold underline">System Health</Link> before relying on the empty queues.</div>;
  }
  if (totalAlerts === 0) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-brand-green-200 bg-brand-green-50 px-5 py-4 mb-6">
        <span className="w-5 h-5 rounded-full bg-brand-green-500 inline-block flex-shrink-0 shrink-0" aria-hidden="true" />
        <p className="text-sm font-medium text-brand-green-800">No operational alerts — applications, outcomes, and funding are all current.</p>
      </div>
    );
  }

  return (
    <div className="mb-6">
      {!complete && <p role="status" className="mb-3 text-sm text-amber-900">Some alert sources are unavailable. These are the alerts from loaded records.</p>}
      <div className="flex items-center gap-2 mb-3">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        <p className="text-sm font-bold text-slate-700 uppercase tracking-widest text-xs">Needs Attention</p>
        <span className="text-xs font-bold bg-amber-100 text-amber-700 rounded-full px-2 py-0.5">{totalAlerts}</span>
      </div>

      <AlertSection icon={<Clock className="h-4 w-4 text-amber-600" />} title="Admissions leads due for follow-up" count={staleLeads.length} viewAllHref="/crm/admissions-follow-up">
        {staleLeads.slice(0, ALERT_PREVIEW_LIMIT).map((lead) => (
          <AlertRow key={lead.id} href={lead.href} label={lead.name ?? 'Admissions lead'} detail={`${lead.days_stale} days since last activity`} />
        ))}
      </AlertSection>

      <AlertSection icon={<Clock className="h-4 w-4 text-amber-600" />} title="Applications stalled 7+ days" count={stalledApplications.length} viewAllHref={APPLICATION_REVIEW_URL}>
        {stalledApplications.slice(0, ALERT_PREVIEW_LIMIT).map((app: any) => {
          const name = app.full_name || [app.first_name, app.last_name].filter(Boolean).join(' ') || app.email || 'Unknown';
          const ageDays = Math.floor((Date.now() - new Date(app.submitted_at || app.created_at).getTime()) / 86400000);
          const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const reviewHref = UUID_RE.test(app.id)
            ? `/applications/review/${app.id}`
            : `/applications?search=${encodeURIComponent(app.email || app.id)}`;
          return <AlertRow key={app.id} href={reviewHref} label={name} detail={`${ageDays}d in ${app.status} · ${app.program_interest ?? app.program_slug ?? 'unknown program'}`} />;
        })}
      </AlertSection>

      <AlertSection icon={<span className="w-4 h-4 rounded-full bg-amber-600 inline-block flex-shrink-0" aria-hidden="true" />} title="Completed — no recorded employment outcome" count={noOutcomeEnrollments.length} viewAllHref="/reports/wioa">
        {noOutcomeEnrollments.slice(0, ALERT_PREVIEW_LIMIT).map((enr: any) => {
          const id = (enr.enrollment_id ?? enr.id ?? enr.participant_id) as string;
          const name = enr.full_name || [enr.first_name, enr.last_name].filter(Boolean).join(' ') || enr.email || (id?.slice(0, 8) + '…');
          return <AlertRow key={enr.participant_id ?? id} href={id ? `/enrollments/${id}` : `/students/${enr.participant_id}`} label={name} detail={`${enr.program_title ?? 'unknown program'} · no outcome recorded`} />;
        })}
      </AlertSection>

      <AlertSection icon={<DollarSign className="h-4 w-4 text-amber-600" />} title="Active enrollments — no funding source" count={missingFundingEnrollments.length} viewAllHref="/reports/wioa?status=active">
        {missingFundingEnrollments.slice(0, ALERT_PREVIEW_LIMIT).map((enr: any) => {
          const id = (enr.id ?? enr.enrollment_id) as string;
          const profile = enr.profiles as { full_name?: string | null; email?: string | null } | null;
          const name = profile?.full_name || profile?.email || enr.full_name || enr.email || (id?.slice(0, 8) + '…');
          return <AlertRow key={id} href={`/enrollments/${id}`} label={name} detail={`${enr.program_title ?? enr.program_slug ?? 'unknown program'} · funding source not set`} />;
        })}
      </AlertSection>

      {openComplianceAlerts.length > 0 && (
        <AlertSection icon={<Flag className="w-4 h-4" />} title="Open Compliance Alerts" count={openComplianceAlerts.length} viewAllHref="/compliance">
          {openComplianceAlerts.slice(0, ALERT_PREVIEW_LIMIT).map((alert: any) => (
            <AlertRow key={alert.id} href={`/compliance?alert=${alert.id}`} label={alert.title ?? alert.alert_type ?? 'Compliance alert'} detail={`${alert.severity ?? 'unknown'} severity · opened ${Math.floor((Date.now() - new Date(alert.created_at).getTime()) / 86400000)}d ago`} />
          ))}
        </AlertSection>
      )}
    </div>
  );
}
