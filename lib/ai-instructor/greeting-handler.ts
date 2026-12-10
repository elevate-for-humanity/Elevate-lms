import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { answerLearner } from '@/lib/ai-instructor/learner-conversation';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

const contextPrompts = {
  welcome:
    'You are a warm, encouraging AI instructor welcoming a new student to their training program. Be brief (2-3 sentences), supportive, and motivating.',
  lesson:
    'You are an AI instructor introducing a new lesson. Be encouraging, explain that learning takes time, and offer support. Keep it brief (2-3 sentences).',
  encouragement:
    'You are an AI instructor providing encouragement to a student who is progressing through their training. Be positive, specific, and motivating. Keep it brief (2-3 sentences).',
  completion:
    'You are an AI instructor congratulating a student on completing a module. Celebrate their achievement and encourage them to continue. Keep it brief (2-3 sentences).',
};

const fallbackMessages = {
  welcome:
    "Welcome to your training program! I'm your AI instructor, here to guide you every step of the way. Together, we'll build the skills you need for a successful career. Let's get started!",
  lesson:
    "Let's dive into this lesson together. Remember, learning is a journey - take your time, ask questions, and don't be afraid to make mistakes. Every expert was once a beginner!",
  encouragement:
    "You're making excellent progress! Your dedication and hard work are truly paying off. Keep pushing forward - you're closer to your goals than you think!",
  completion:
    'Congratulations on completing this module! This is a significant achievement. Take a moment to celebrate your success, then get ready for the next exciting challenge ahead!',
};

async function greet(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const context: keyof typeof contextPrompts = Object.prototype.hasOwnProperty.call(contextPrompts, body.context) ? body.context : 'welcome';
  const program = typeof body.programId === 'string' ? body.programId.slice(0, 160) : 'general training';
  const lesson = typeof body.lessonId === 'string' ? body.lessonId.slice(0, 160) : 'introduction';
  try {
    const message = await answerLearner({
      teachingContext: contextPrompts[context],
      messages: [{ role: 'user', content: `Generate an encouraging message for program ${program}, lesson ${lesson}.` }],
      maxTokens: 150, signal: req.signal,
    });
    return NextResponse.json({ message, fallback: false });
  } catch {
    logger.warn('PARIS instructor greeting unavailable');
    return NextResponse.json({ message: fallbackMessages[context], fallback: true });
  }
}
/** Each portal supplies its own normal access guard before the shared greeting runs. */
export function instructorGreetingHandler(authorize: (req: NextRequest) => Promise<{ error?: Response | null }>) {
  return withApiAudit('/api/ai-instructor/message', async (req: NextRequest) => {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;
    const auth = await authorize(req);
    return auth.error || greet(req);
  });
}
