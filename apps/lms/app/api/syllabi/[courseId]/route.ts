import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadCourseSyllabus, syllabusToText } from '@/lib/lms/course-syllabus';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Downloadable syllabus generated from the live published course structure.
export async function GET(_request: Request, { params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(courseId)) {
    return NextResponse.json({ error: 'Invalid course' }, { status: 400 });
  }
  const db = await requireAdminClient();
  const syllabus = await loadCourseSyllabus(db, courseId);
  if (!syllabus) return NextResponse.json({ error: 'Syllabus not found' }, { status: 404 });
  const filename = `${(syllabus.course.slug || syllabus.course.title).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-syllabus.txt`;
  return new Response(syllabusToText(syllabus), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
