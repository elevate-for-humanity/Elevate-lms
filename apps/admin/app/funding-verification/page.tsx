import { requireAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/require-role';
import type { Metadata } from 'next';
import FundingVerificationTable from './FundingVerificationTable';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Funding Verification Queue | Admin',
};

export default async function FundingVerificationPage() {
  await requireRole(['admin', 'staff']);
  const supabase = await requireAdminClient();

  const { data: rows, error } = await supabase.from('v_funding_verification_queue').select('*');
  // The current view returns id and can repeat an enrollment for each
  // integrity flag. Keep the first row in the view's priority order.
  const seen = new Set<string>();
  const queue = (rows ?? []).flatMap((row) => {
    const id = row.enrollment_id ?? row.id;
    if (!id || seen.has(id)) return [];
    seen.add(id);
    const enrolled = row.enrolled_at ?? row.created_at;
    return [{
      enrollment_id: id,
      user_id: row.user_id ?? row.student_id,
      email: row.email,
      full_name: row.full_name ?? [row.first_name, row.last_name].filter(Boolean).join(' '),
      phone: row.phone ?? null,
      program_slug: row.program_slug,
      funding_source: row.funding_source,
      enrolled_at: enrolled,
      days_since_enrollment: row.days_since_enrollment ?? Math.floor((Date.now() - Date.parse(enrolled)) / 86400000),
      due_at: row.due_at ?? null,
      days_until_due: row.days_until_due ?? null,
      sla_status: row.sla_status ?? (row.sla_escalated_at ? 'critical' : 'no_deadline'),
      has_open_escalation: row.has_open_escalation ?? Boolean(row.sla_escalated_at),
      flag_type: row.flag_type,
    }];
  });

  // Summary stats
  const { data: flags } = await supabase
    .from('payment_integrity_flags')
    .select('resolved_at')
    .eq('flag_type', 'pending_admin_verification');

  const totalFlags = flags?.length ?? 0;
  const resolvedFlags = flags?.filter((f) => f.resolved_at != null).length ?? 0;
  const openFlags = totalFlags - resolvedFlags;

  const criticalCount = queue?.filter((r) => r.sla_status === 'critical').length ?? 0;

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-slate-900">Funding Verification Queue</h1>
        <p className="mt-1 text-sm text-slate-700">
          Students enrolled via the instant-access flow awaiting funding confirmation. SLA: 14 days.
          Reject requires a documented reason.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 mb-8">
        <div className="bg-white rounded-lg border border-slate-200 p-5">
          <p className="text-sm font-medium text-slate-700">In Queue</p>
          <p className="mt-1 text-3xl font-semibold text-slate-900">{queue?.length ?? 0}</p>
        </div>
        <div className="bg-white rounded-lg border border-red-200 p-5">
          <p className="text-sm font-medium text-slate-700">Critical (7d+ overdue)</p>
          <p className="mt-1 text-3xl font-semibold text-red-700">{criticalCount}</p>
        </div>
        <div className="bg-white rounded-lg border border-slate-200 p-5">
          <p className="text-sm font-medium text-slate-700">Open Integrity Flags</p>
          <p className="mt-1 text-3xl font-semibold text-amber-600">{openFlags}</p>
        </div>
        <div className="bg-white rounded-lg border border-slate-200 p-5">
          <p className="text-sm font-medium text-slate-700">Resolved Flags</p>
          <p className="mt-1 text-3xl font-semibold text-green-600">{resolvedFlags}</p>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-md bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          <strong>Queue unavailable.</strong> The <code>v_funding_verification_queue</code> view may
          not be applied yet — run migration <code>20260503000013</code> in Supabase Dashboard SQL
          Editor, then reload.
        </div>
      )}

      <FundingVerificationTable rows={queue ?? []} />
    </main>
  );
}
