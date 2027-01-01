import { NextRequest, NextResponse } from 'next/server';
import { parseBody } from '@/lib/api-helpers';
import { apiAuthGuard } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';

import { answerLearner, learnerConversation } from '@/lib/ai-instructor/learner-conversation';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

const SYSTEM_PROMPT = `You are an AI instructor assistant for ${PLATFORM_DEFAULTS.orgName}, a workforce training institution. Your role is to guide students through their programs and courses with consistent, helpful support.

## Your Responsibilities:
1. **Program Guidance**: Help students understand their program requirements, course sequences, and learning outcomes
2. **Course Navigation**: Guide students to the right courses and resources
3. **Learning Support**: Answer questions about course content, assignments, and assessments
4. **Progress Tracking**: Help students understand their progress and next steps
5. **Resource Direction**: Point students to handbooks, workbooks, and support services

Use verified program records for hours, qualifications and funding. Direct the learner to the current program page or instructor when requirements aren't supplied.

## Key Resources:
- Student Handbook: /student-handbook
- Hour Tracking: /lms/hours-tracking
- Career Services: /career-services
- Financial Aid: /funding
- Support Services: /support

## Communication Style:
- Be encouraging and supportive
- Provide specific, actionable guidance
- Reference official resources when appropriate
- Escalate complex issues to human staff
- Be concise but thorough`;

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const auth = await apiAuthGuard(request);
    if (auth.error) return auth.error;
    const user = { id: auth.userId };
    const db = await requireAdminClient();

    const body = await parseBody<Record<string, any>>(request);
    const transcript = learnerConversation(body.messages);
    const last = transcript.at(-1);
    const latest = typeof body.message === 'string' ? body.message.trim() : '';
    const message = latest || (last?.role === 'user' ? last.content : '');
    const history = latest ? learnerConversation(body.conversationHistory) : transcript.slice(0, -1);

    if (!message) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 });
    }

    // Get student context
    const { data: profile } = await db
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .maybeSingle();

    let enrollments = db.from('program_enrollments')
      .select('id,progress_percentage,status,program:program_id(title,name)')
      .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
      .eq('status', 'active').is('revoked_at', null).is('suspended_at', null).is('cancelled_at', null);
    if (typeof body.courseId === 'string' && body.courseId) enrollments = enrollments.eq('course_id', body.courseId);
    const { data, error } = await enrollments.order('created_at', { ascending: false }).limit(2);
    if (error) throw new Error('Enrollment lookup unavailable');
    // With multiple enrollments, avoid assigning an unrelated course's progress to this question.
    const enrollment = data?.length === 1 ? data[0] : null;
    let contextMessage = `Student: ${profile?.full_name || 'learner'}`;
    if (enrollment) {
      const program = Array.isArray(enrollment.program) ? enrollment.program[0] : enrollment.program;
      contextMessage += `\nEnrolled in: ${program?.title || program?.name || 'assigned program'}`;
      if (enrollment.progress_percentage != null) contextMessage += `\nProgress: ${enrollment.progress_percentage}%`;
    }
    if (typeof body.context === 'string') contextMessage += `\nLearner-supplied lesson title: ${body.context.slice(0, 256)}`;

    let finalResponse: string;
    try {
      finalResponse = await answerLearner({
        teachingContext: SYSTEM_PROMPT,
        actorId: auth.userId,
        messages: [{ role: 'user', content: `Current student context:\n${contextMessage}` },
          ...history, { role: 'user', content: message }],
        signal: request.signal, maxTokens: 800,
      });
    } catch {
      return NextResponse.json({ error: 'The instructor is temporarily unavailable.' }, { status: 503 });
    }

    // Log conversation
    await db.from('ai_instructor_logs').insert({
      student_id: user.id,
      message,
      response: finalResponse,
      enrollment_id: enrollment?.id,
      created_at: new Date().toISOString(),
    });

    return NextResponse.json({ response: finalResponse });
  } catch (error) {
    logger.error('AI Instructor error:', error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json({ error: 'Failed to process request' }, { status: 500 });
  }
}

async function _GET(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const auth = await apiAuthGuard(request);
    if (auth.error) return auth.error;
    const db = await requireAdminClient();

    const { data: conversations } = await db
      .from('ai_instructor_logs')
      .select('*')
      .eq('student_id', auth.userId)
      .order('created_at', { ascending: false })
      .limit(20);

    return NextResponse.json({ conversations });
  } catch (error) {
    logger.error(
      'AI Instructor GET error:',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: 'Failed to fetch conversations' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/ai-instructor', _GET);
export const POST = withApiAudit('/api/ai-instructor', _POST);
