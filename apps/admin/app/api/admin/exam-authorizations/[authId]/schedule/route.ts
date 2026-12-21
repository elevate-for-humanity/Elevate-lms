// pre-auth-registry: exempt - authenticated testing-center operation; apiRequireTestingCenter runs before the privileged exam_scheduling insert.
import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireTestingCenter } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError } from '@/lib/api/safe-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ authId: string }> }) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireTestingCenter(request);
  if (auth.error) return auth.error;

  const { authId } = await params;
  const body = await request.json().catch(() => ({}));
  const { scheduled_date, scheduled_time, testing_center, confirmation_number } = body;
  if (!scheduled_date) return safeError('scheduled_date is required', 400);

  const db = await requireAdminClient();
  const { data: existing, error: fetchErr } = await db
    .from('exam_authorizations')
    .select('id, status, user_id, program_id, enrollment_id, credential_id')
    .eq('id', authId)
    .maybeSingle();
  if (fetchErr || !existing) return safeError('Authorization not found', 404);
  if (!['authorized', 'pending', 'fee_charged', 'scheduled'].includes(existing.status)) {
    return safeError(`Cannot schedule: status is '${existing.status}'`, 409);
  }

  const { data: scheduleId, error: scheduleError } = await db.rpc('schedule_verified_exam', {
    p_auth_id: authId, p_date: scheduled_date, p_time: scheduled_time || null,
    p_center: testing_center || null, p_confirmation: confirmation_number || null, p_selection_id: body.selection_id || null,
  });
  if (scheduleError) return safeError('The enrollment, exact exam, voucher, or authorization could not be verified for scheduling.', 422);
  return NextResponse.json({ success: true, scheduled_date, scheduleId });
}
