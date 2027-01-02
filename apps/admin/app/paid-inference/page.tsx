import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import ApprovePaidInferenceButton from './ApprovePaidInferenceButton';

export const dynamic = 'force-dynamic';

/**
 * Paid-inference approval queue. The approval endpoint
 * (/api/admin/paid-inference/[requestId]/approve) and the gateway's
 * approval_required state were built, but no surface listed the waiting
 * requests or could approve them — every gated paid-inference request sat
 * stuck forever. This page is that surface: it lists exactly the requests
 * in approval_required and approves them through the audited route.
 */
export default async function PaidInferenceApprovalsPage() {
  await requireRole(['admin', 'staff']);
  const db = await requireAdminClient();
  const { data: requests } = await db
    .from('paid_inference_requests')
    .select('id,status,provider,model,operation,projected_cost_micros,course_id,lesson_id,created_at')
    .eq('status', 'approval_required')
    .order('created_at', { ascending: true })
    .limit(200);

  const rows = requests ?? [];

  return (
    <main className="space-y-5 p-4 sm:p-8">
      <h1 className="text-3xl font-black">Paid inference approvals</h1>
      <p className="max-w-3xl text-slate-700">
        Paid AI inference requests that hit the approval gate wait here. Approving a request
        releases it through the paid-inference gateway and writes an audit-log entry with the
        provider, model, and projected cost. Nothing is approved automatically.
      </p>
      {rows.map((r: any) => (
        <article key={r.id} className="rounded-xl border bg-white p-5">
          <h2 className="text-xl font-bold">{r.operation || 'Paid inference request'}</h2>
          <p className="mt-1 text-slate-700">
            Provider: {r.provider || '—'} · Model: {r.model || '—'}
          </p>
          <p className="text-slate-700">
            Projected cost:{' '}
            {typeof r.projected_cost_micros === 'number'
              ? (r.projected_cost_micros / 1_000_000).toLocaleString('en-US', {
                  style: 'currency',
                  currency: 'USD',
                })
              : '—'}
          </p>
          {r.course_id && <p className="text-slate-700">Course: {r.course_id}</p>}
          {r.lesson_id && <p className="text-slate-700">Lesson: {r.lesson_id}</p>}
          <p className="text-sm text-slate-500">
            Requested {r.created_at ? new Date(r.created_at).toLocaleString('en-US') : '—'}
          </p>
          <div className="mt-4">
            <ApprovePaidInferenceButton requestId={r.id} />
          </div>
        </article>
      ))}
      {!rows.length && <p>No paid inference requests are waiting for approval.</p>}
    </main>
  );
}
