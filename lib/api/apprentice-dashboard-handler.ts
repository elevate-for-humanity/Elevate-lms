/**
 * Shared dashboard data handler for cosmetology, nail-tech, esthetician PWA.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { safeError, safeInternalError } from '@/lib/api/safe-error';

export async function handleDashboard(request: NextRequest, discipline: string) {
  try {
    const supabase = await createClient();
    // Shared session resolution: an expired access token with a valid
    // refresh token authenticates instead of answering 401, and a
    // temporary verification failure answers a retryable 503.
    const session = await getVerifiedUser(supabase);
    if (session.status === 'verification_unavailable') {
      return safeError('Sign-in verification is temporarily unavailable', 503);
    }
    const user = session.user;
    if (!user) return safeError('Unauthorized', 401);

    const { data: profile } = await supabase
      .from('profiles')
      .select('first_name, last_name')
      .eq('id', user.id)
      .maybeSingle();

    const name = profile
      ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || 'Apprentice'
      : 'Apprentice';

    // Total approved hours for this discipline
    const { data: hoursData } = await supabase
      .from('apprenticeship_hours')
      .select('hours, date')
      .eq('user_id', user.id)
      .eq('discipline', discipline)
      .eq('status', 'approved');

    const totalHours = (hoursData ?? []).reduce((sum, r) => sum + (r.hours ?? 0), 0);

    // Hours with a date in the current calendar week (Sunday–Saturday, UTC).
    // Filter on the `date` column (YYYY-MM-DD), not submitted_at, so that
    // hours approved after the week they were worked still count correctly.
    const now = new Date();
    const weekStartDate = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - now.getUTCDay(), // back to Sunday
      ),
    )
      .toISOString()
      .split('T')[0];

    const weeklyHours = (hoursData ?? [])
      .filter((r) => r.date && r.date >= weekStartDate)
      .reduce((sum, r) => sum + (r.hours ?? 0), 0);

    return NextResponse.json({
      name,
      totalHours: Math.round(totalHours * 10) / 10,
      weeklyHours: Math.round(weeklyHours * 10) / 10,
      startDate: null,
    });
  } catch (err) {
    return safeInternalError(err, 'Failed to load dashboard');
  }
}
