import { requireAuth } from '@/lib/api/requireAuth';
import { instructorGreetingHandler } from '@/lib/ai-instructor/greeting-handler';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = instructorGreetingHandler(requireAuth);
