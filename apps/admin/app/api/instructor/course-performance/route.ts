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

    // Get courses and enrollment counts from canonical table
    const { data: enrollmentRows, error: enrollmentError } = await supabase
      .from('program_enrollments')
      .select('program_id, status')
      .limit(200);

    if (enrollmentError) throw enrollmentError;

    const programIds = [...new Set((enrollmentRows || []).map((e) => e.program_id).filter(Boolean))];
    const { data: programRows, error: programError } = programIds.length
      ? await supabase.from('programs').select('id, title').in('id', programIds)
      : { data: [], error: null };
    if (programError) throw programError;
    const programTitles = new Map((programRows || []).map((p: any) => [p.id, p.title]));
    const enrollments = (enrollmentRows || []).map((e) => ({
      ...e,
      programs: { title: programTitles.get(e.program_id) },
    }));

    // Aggregate by program
    const programStats: Record<string, { name: string; students: number; completed: number }> = {};

    (enrollments || []).forEach((e: any) => {
      const programId = e.program_id;
      const title = e.programs?.title || 'Unknown Program';

      if (!programStats[programId]) {
        programStats[programId] = { name: title, students: 0, completed: 0 };
      }
      programStats[programId].students++;
      if (e.status === 'completed') programStats[programId].completed++;
    });

    const courses = Object.values(programStats)
      .slice(0, 5)
      .map((p) => ({
        name: p.name.length > 30 ? p.name.substring(0, 27) + '...' : p.name,
        students: p.students,
        completion: p.students > 0 ? Math.round((p.completed / p.students) * 100) : 0,
      }));

    return NextResponse.json({ courses });
  } catch (error) {
    logger.error('Course performance error:', error);
    return NextResponse.json({ error: 'Program performance could not be loaded.' }, { status: 503 });
  }
}
export const GET = withApiAudit('/api/instructor/course-performance', _GET);
