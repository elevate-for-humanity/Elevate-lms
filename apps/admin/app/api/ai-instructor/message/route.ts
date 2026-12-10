import { apiRequireRoles } from '@/lib/admin/guards';
import { instructorGreetingHandler } from '@/lib/ai-instructor/greeting-handler';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = instructorGreetingHandler(request => apiRequireRoles(request, ['admin', 'staff']));
