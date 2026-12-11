import { logger } from '@/lib/logger';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Get lesson progress for courses taught by this instructor
    const { data: progress } = await supabase
      .from('lesson_progress')
      .select('created_at, completed')
      .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());

    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const engagement: Record<string, { views: number; completions: number }> = {};

    // Initialize all days
    days.forEach((day) => {
      engagement[day] = { views: 0, completions: 0 };
    });

    // Aggregate data
    (progress || []).forEach((p) => {
      const day = days[new Date(p.created_at).getDay()];
      engagement[day].views++;
      if (p.completed) engagement[day].completions++;
    });

    const result = days
      .slice(1)
      .concat(days[0])
      .map((day) => ({
        day,
        views: engagement[day].views,
        completions: engagement[day].completions,
      }));

    return NextResponse.json({ engagement: result });
  } catch (error) {
    logger.error('Engagement stats error:', error);
    return NextResponse.json({ engagement: [] }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/instructor/engagement-stats', _GET);
