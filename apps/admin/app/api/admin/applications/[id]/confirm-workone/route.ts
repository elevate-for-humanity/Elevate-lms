import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeDbError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { workone_approval_ref?: string };

  const db = await requireAdminClient();

  const { data: app, error: fetchErr } = await db
    .from('applications')
    .select('id, status, funding_type')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr) return safeDbError(fetchErr, 'Lookup failed');
  if (!app) return safeError('Requested application is unavailable', 404);
  const referred = app.status === 'pending_admin_review' &&
    ['wioa', 'wrg', 'workone'].includes(app.funding_type);
  if (!referred && !['pending_workone', 'funding_review', 'submitted'].includes(app.status)) {
    return safeError(`Cannot confirm WorkOne on application with status: ${app.status}`, 409);
  }

  const update = db
    .from('applications')
    .update({
      has_workone_approval: true,
      workone_approval_ref: body.workone_approval_ref ?? null,
      eligibility_status: 'verified',
      // Move to under_review so staff can proceed with final approval
      status: 'under_review',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('status', app.status);
  if (referred) update.eq('funding_type', app.funding_type);
  const { data: confirmed, error } = await update.select('id').maybeSingle();

  if (error) return safeDbError(error, 'Failed to confirm WorkOne approval');
  if (!confirmed) return safeError('Application changed. Refresh before confirming funding.', 409);

  // Keep the applicant's WorkOne progress record in agreement with the
  // application. This route previously wrote ONLY applications, so an
  // applicant confirmed here kept a progress view showing
  // progress_status 'not_started' / funding_status NULL while the
  // application said approved (verified in production: every
  // has_workone_approval application disagreed with its progress row).
  // The progress API reads workone_survey_responses; both stores must
  // carry the same approval truth. A row exists only when the applicant
  // went through the WorkOne handoff — update it when present, never
  // fabricate one here.
  const now = new Date().toISOString();
  const { error: syncError } = await db
    .from('workone_survey_responses')
    .update({
      progress_status: 'approved',
      funding_status: 'approved',
      approval_reference: body.workone_approval_ref ?? null,
      went_to_workone: true,
      signed_up_for_funding: true,
      still_needs_to_go: false,
      updated_at: now,
    })
    .eq('application_id', id);
  if (syncError) {
    return safeDbError(syncError, 'WorkOne approval confirmed, but the applicant progress record could not be synced. Retry or check the progress record.');
  }

  return NextResponse.json({ ok: true });
}
