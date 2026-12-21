import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface CourseSyllabus {
  course: { id: string; title: string; slug: string | null; description: string | null; duration_hours: number | null; updated_at: string | null };
  modules: {
    id: string;
    title: string;
    lessons: { id: string; title: string; duration_minutes: number | null; objectives: string[] }[];
  }[];
  lessonCount: number;
  totalMinutes: number;
}

export async function loadCourseSyllabus(
  db: SupabaseClient<any>,
  courseId: string,
): Promise<CourseSyllabus | null> {
  const { data: course } = await db
    .from('courses')
    .select('id,title,slug,description,duration_hours,updated_at,status')
    .eq('id', courseId)
    .eq('status', 'published')
    .maybeSingle();
  if (!course) return null;
  const [{ data: modules }, { data: lessons }] = await Promise.all([
    db.from('course_modules').select('id,title,order_index').eq('course_id', courseId).eq('is_published', true).order('order_index'),
    db.from('course_lessons').select('id,module_id,title,order_index,duration_minutes,learning_objectives').eq('course_id', courseId).eq('is_published', true).order('order_index'),
  ]);
  const byModule = new Map<string, CourseSyllabus['modules'][number]['lessons']>();
  for (const lesson of lessons ?? []) {
    const list = byModule.get(lesson.module_id) ?? [];
    list.push({
      id: lesson.id,
      title: lesson.title,
      duration_minutes: lesson.duration_minutes ?? null,
      objectives: Array.isArray(lesson.learning_objectives)
        ? lesson.learning_objectives.filter((o: unknown) => typeof o === 'string')
        : [],
    });
    byModule.set(lesson.module_id, list);
  }
  const moduleList = (modules ?? [])
    .map((m: any) => ({ id: m.id, title: m.title, lessons: byModule.get(m.id) ?? [] }))
    .filter((m) => m.lessons.length > 0);
  // Lessons without a published module still belong on the syllabus.
  const orphanLessons = (lessons ?? []).filter(
    (l: any) => !moduleList.some((m) => m.id === l.module_id),
  );
  if (orphanLessons.length) {
    moduleList.push({
      id: 'additional',
      title: 'Additional Lessons',
      lessons: orphanLessons.map((l: any) => ({
        id: l.id,
        title: l.title,
        duration_minutes: l.duration_minutes ?? null,
        objectives: Array.isArray(l.learning_objectives)
          ? l.learning_objectives.filter((o: unknown) => typeof o === 'string')
          : [],
      })),
    });
  }
  return {
    course,
    modules: moduleList,
    lessonCount: (lessons ?? []).length,
    totalMinutes: (lessons ?? []).reduce((sum: number, l: any) => sum + (l.duration_minutes || 0), 0),
  };
}

export function syllabusToText(syllabus: CourseSyllabus): string {
  const lines: string[] = [
    `Elevate for Humanity — Course Syllabus`,
    ``,
    syllabus.course.title,
  ];
  if (syllabus.course.description) lines.push('', syllabus.course.description);
  lines.push(
    '',
    `Modules: ${syllabus.modules.length} · Lessons: ${syllabus.lessonCount}` +
      (syllabus.course.duration_hours ? ` · Program hours: ${syllabus.course.duration_hours}` : '') +
      (syllabus.totalMinutes ? ` · Lesson time: ${Math.round(syllabus.totalMinutes / 60)} hours` : ''),
  );
  syllabus.modules.forEach((module, i) => {
    lines.push('', `${i + 1}. ${module.title}`);
    module.lessons.forEach((lesson, j) => {
      lines.push(`   ${i + 1}.${j + 1} ${lesson.title}${lesson.duration_minutes ? ` (${lesson.duration_minutes} min)` : ''}`);
      lesson.objectives.forEach((objective) => lines.push(`        - ${objective}`));
    });
  });
  lines.push('', `Generated ${new Date().toISOString().slice(0, 10)} from the live course structure.`);
  return lines.join('\n');
}
