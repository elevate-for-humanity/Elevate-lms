import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { requireUser } from '@/lib/server/require-user';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { customerCourseAccess, CustomerCourseAccessError } from '@/lib/course-builder/customer-access';
import { loadCustomerCourses, saveCustomerCourse } from '@/lib/course-builder/customer-editor';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
async function handle(req: NextRequest, write: boolean) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  // Session-cookie writes come only from this visible app, never cross-site forms.
  if (write && req.headers.get('origin') !== req.nextUrl.origin)
    return NextResponse.json({ error: 'Open Course Builder on this site before saving.' }, { status: 403, headers });
  try {
    const { user } = await requireUser();
    const access = await customerCourseAccess(user.id);
    if (write && Number(req.headers.get('content-length') || 0) > 150000)
      return NextResponse.json({ error: 'Lesson is too large.' }, { status: 413, headers });
    const raw = write ? await req.text() : '';
    if (raw.length > 150000) return NextResponse.json({ error: 'Lesson is too large.' }, { status: 413, headers });
    const result = write ? await saveCustomerCourse(access, JSON.parse(raw)) : await loadCustomerCourses(access, req.nextUrl.searchParams.get('courseId') || undefined);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof Error && (error.message === 'UNAUTHENTICATED' || error.message.startsWith('AUTH_FAILED:')))
      return NextResponse.json({ error: 'Sign in to use Course Builder.' }, { status: 401, headers });
    const status = error instanceof CustomerCourseAccessError ? error.status : error instanceof ZodError || error instanceof SyntaxError ? 400 : 503;
    return NextResponse.json({ error: status === 503 ? 'Course Builder is temporarily unavailable. Your saved work is preserved.' : error instanceof CustomerCourseAccessError ? error.message : 'Check the course fields and try again.' }, { status, headers });
  }
}
export async function GET(req: NextRequest) { return handle(req, false); }
export async function POST(req: NextRequest) { return handle(req, true); }
