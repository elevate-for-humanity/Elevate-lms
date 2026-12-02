import type { SupabaseClient } from '@/lib/supabase';

/** An enrollment confirmation must have a real account and the matching enrolled program. */
export async function findOnboardingEmailEnrollment(
  db: SupabaseClient,
  application: { status?: string | null; user_id?: string | null; program_id?: string | null },
): Promise<string | null> {
  if (!['approved', 'enrolled'].includes(String(application.status)) || !application.user_id || !application.program_id) return null;
  const { data, error } = await db.from('program_enrollments')
    .select('id')
    .eq('user_id', application.user_id)
    .eq('program_id', application.program_id)
    .in('status', ['active', 'enrolled'])
    .in('enrollment_state', ['active', 'enrolled'])
    .is('revoked_at', null)
    .is('cancelled_at', null)
    .is('suspended_at', null)
    .is('refunded_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error('Unable to verify the approved enrollment for onboarding email');
  return data?.id ?? null;
}
