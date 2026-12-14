import { logger } from '@/lib/logger';
// app/api/courses/[courseId]/check-completion/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { checkProgramReadiness, completeProgramEnrollment } from '@/lib/lms/completion-evaluator';
import type { partnerModuleEvidence } from '@/lib/lms/partner-module-evidence';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ courseId: string }> };

async function check(req: NextRequest, { params }: Params) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const { courseId } = await params;

  const session = await getVerifiedUser(supabase);
  if (session.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = session.user;

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(courseId)) {
    return NextResponse.json({error:'Invalid course identifier'},{status:400});
  }
  try {
    const owner = `user_id.eq.${user.id},and(user_id.is.null,student_id.eq.${user.id})`;
    const {data: links, error: linkError} = await supabase.from('program_courses')
      .select('program_id').eq('course_id',courseId).eq('is_required',true);
    if (linkError) throw linkError;
    const ids = [...new Set([courseId,...(links ?? []).map(row=>row.program_id).filter(Boolean)])];
    const enrollments = await supabase.from('program_enrollments').select('id,program_id,status')
      .or(owner).or(`course_id.eq.${courseId},program_id.in.(${ids.join(',')})`).limit(2);
    if (enrollments.error) throw enrollments.error;
    if (!enrollments.data?.length) return NextResponse.json({error:'Enrollment not found'},{status:404});
    if (enrollments.data.length !== 1) return NextResponse.json({error:'Select a single program enrollment'},{status:409});
    const enrollment = enrollments.data[0];
    const result = await checkProgramReadiness(enrollment.id,user.id,enrollment.program_id);
    const summary = result.evidence.partnerModules as Awaited<ReturnType<typeof partnerModuleEvidence>>;
    const external_complete = summary.pending_modules.length === 0;
    const status = {
      can_complete:result.ready, internal_complete:result.completedCourses === result.totalRequiredCourses && result.totalRequiredCourses > 0,
      external_complete, external_summary:summary, missing_requirements:result.missingRequirements,
    };
    if (req.method === 'GET') return NextResponse.json(status);
    if (!result.ready) return NextResponse.json({...status,error:'Requirements not met',
      code:external_complete?'INTERNAL_INCOMPLETE':'EXTERNAL_INCOMPLETE',pending_modules:summary.pending_modules},{status:409});
    if (enrollment.status !== 'completed') await completeProgramEnrollment(enrollment.id,user.id,enrollment.program_id);
    return NextResponse.json({ok:true,message:'Program completion verified.'});
  } catch (error) {
    logger.error('Course completion check failed',error);
    return NextResponse.json({error:'Completion could not be confirmed.'},{status:503});
  }
}
export const GET = withApiAudit('/api/courses/[courseId]/check-completion', check);
export const POST = withApiAudit('/api/courses/[courseId]/check-completion', check);
