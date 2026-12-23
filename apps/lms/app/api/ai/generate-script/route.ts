import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { NextResponse } from 'next/server';
import { aiChat } from '@/lib/ai/ai-service';
import { longJobDeadlineSignal } from '@/lib/ai/deadline-chain';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAuth } from '@/lib/api/requireAuth';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function _POST(req: Request) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseTitle, moduleTitle, moduleDescription, duration } = await req.json();
    if (!moduleTitle) return NextResponse.json({ error: 'Module title is required' }, { status: 400 });

    const wordCount = duration * 150;
    const prompt = `You are an expert career coach creating video course content. Write a professional, engaging script for a video lesson.

Course: ${courseTitle}
Module: ${moduleTitle}
Description: ${moduleDescription}
Target Duration: ${duration} minutes (~${wordCount} words)

Guidelines:
- Write in a conversational, professional tone
- Start with a hook to grab attention
- Include practical, actionable advice
- Use examples and scenarios
- End with a clear summary and call-to-action
- Format for a talking-head video (no visual cues needed)
- Write approximately ${wordCount} words

Write the complete script now:`;

    const completion = await aiChat({
      signal: longJobDeadlineSignal(),
      model: 'gpt-4.1',
      messages: [
        { role: 'system', content: 'You are an expert career coach and instructional designer. You create engaging, practical video scripts that help people advance their careers.' },
        { role: 'user', content: prompt },
      ],
      maxTokens: 4000,
      temperature: 0.7,
    });

    return NextResponse.json({ script: completion.content || '' });
  } catch (error: any) {
    logger.error('Script generation error', normalizeError(error, 'Script generation failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/ai/generate-script', _POST);
