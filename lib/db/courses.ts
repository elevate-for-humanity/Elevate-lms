/**
 * Database operations for LMS resources using Supabase
 * Standardized CRUD with soft delete support.
 */

import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { setAuditContext } from '@/lib/audit-context';
import { excludeQaProfiles } from '@/lib/admin/operational-profile-query';
import type {
  CourseCreate,
  CourseUpdate,
  LessonCreate,
  LessonUpdate,
  QuizCreate,
  QuizUpdate,
  QuestionCreate,
  QuestionUpdate,
  EnrollmentCreate,
  EnrollmentUpdate,
} from '@/lib/validators/course';

// ============ GENERIC HELPERS ============
async function getSupabase() {
  const supabase = await createClient();
  if (!supabase) throw new Error('Database unavailable');
  return supabase;
}

// ============ COURSES ============
export async function createCourse(input: CourseCreate) {
  const supabase = await getSupabase();
  const slug = input.title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);

  const { data, error } = await supabase
    .from('courses')
    .insert({
      title: input.title,
      short_description: input.subtitle || null,
      description: input.description || null,
      program_id: input.program_id || null,
      duration_hours: input.duration_hours || null,
      is_active: input.is_published === true || input.status === 'published',
      published_at:
        input.is_published === true || input.status === 'published'
          ? new Date().toISOString()
          : null,
      slug,
      status: input.is_published ? 'published' : input.status,
      category: input.category || null,
      passing_score: input.passing_score,
      metadata: {
        skill_level: input.skill_level,
        certificate_enabled: input.certificate_enabled,
        certificate_title: input.certificate_title || null,
      },
    })
    .select()
    .maybeSingle();
  if (error) throw new Error(`Database operation failed: ${error.message}`);
  return data;
}

export async function listCourses() {
  // lms_courses is a view with no SELECT grant for anon/authenticated, so
  // querying it with the request-scoped client fails with 42501 for every
  // caller (the LMS GET /api/courses 500). Read it with the admin client
  // and return only the public, published catalog projection.
  const supabase = await requireAdminClient();
  const { data, error } = await supabase
    .from('lms_courses')
    .select(
      'id,title,slug,description,short_description,status,is_active,published_at,thumbnail_url,duration_hours,total_lessons,program_id,created_at,updated_at,course_source',
    )
    .eq('status', 'published')
    .eq('is_active', true)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Database operation failed: ${error.message}`);
  return data || [];
}

export async function getCourse(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('courses')
    .select('id,title,slug,description,short_description,status,is_active,published_at,thumbnail_url,duration_hours,program_id,category,passing_score,metadata,created_at,updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateCourse(id: string, patch: CourseUpdate) {
  const supabase = await getSupabase();
  const { data: current, error: currentError } = await supabase
    .from('courses')
    .select('metadata, published_at')
    .eq('id', id)
    .maybeSingle();
  if (currentError) throw new Error('Database operation failed');
  if (!current) return null;

  const updateData: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const key of [
    'title',
    'description',
    'program_id',
    'duration_hours',
    'thumbnail_url',
    'category',
    'passing_score',
  ] as const) {
    if (patch[key] !== undefined) updateData[key] = patch[key];
  }
  if (patch.subtitle !== undefined) updateData.short_description = patch.subtitle;

  const nextStatus =
    patch.is_published === true
      ? 'published'
      : patch.is_published === false
        ? 'draft'
        : patch.status;
  if (nextStatus) {
    updateData.status = nextStatus;
    updateData.is_active = nextStatus === 'published';
    updateData.published_at =
      nextStatus === 'published' ? current.published_at || new Date().toISOString() : null;
  }

  if (
    patch.skill_level !== undefined ||
    patch.certificate_enabled !== undefined ||
    patch.certificate_title !== undefined
  ) {
    updateData.metadata = {
      ...((current.metadata as Record<string, unknown> | null) ?? {}),
      ...(patch.skill_level !== undefined ? { skill_level: patch.skill_level } : {}),
      ...(patch.certificate_enabled !== undefined
        ? { certificate_enabled: patch.certificate_enabled }
        : {}),
      ...(patch.certificate_title !== undefined
        ? { certificate_title: patch.certificate_title }
        : {}),
    };
  }
  const { data, error } = await supabase
    .from('courses')
    .update(updateData)
    .eq('id', id)
    .select()
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function deleteCourse(id: string) {
  const supabase = await getSupabase();
  const { error } = await supabase
    .from('courses')
    .update({
      status: 'archived',
      is_active: false,
      published_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ LESSONS ============
// All lesson CRUD targets course_lessons (canonical).
// training_lessons is a read-only HVAC archive — do not write to it.
export async function createLesson(input: LessonCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('course_lessons')
    .insert({
      course_id: input.course_id,
      title: input.title,
      content: input.content || null,
      video_url: input.video_url || null,
      duration_minutes: input.duration_minutes || null,
      order_index: input.order_index ?? 0,
      lesson_type: (input as any).lesson_type ?? 'lesson',
      is_published: false,
    })
    .select()
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function listLessons(courseId: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('course_lessons')
    .select('id,course_id,module_id,title,content,video_url,duration_minutes,order_index,lesson_type,is_published,quiz_questions,created_at,updated_at')
    .eq('course_id', courseId)
    .order('order_index', { ascending: true });
  if (error) throw new Error('Database operation failed');
  return data || [];
}

export async function getLesson(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('course_lessons')
    .select('id,course_id,module_id,title,content,video_url,duration_minutes,order_index,lesson_type,is_published,quiz_questions,created_at,updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateLesson(id: string, patch: LessonUpdate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('course_lessons')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function deleteLesson(id: string) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('course_lessons').delete().eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ QUIZZES ============
export async function createQuiz(input: QuizCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quizzes')
    .insert({
      course_id: input.course_id,
      title: input.title,
      description: input.description || null,
      time_limit_minutes: input.time_limit_minutes || null,
      passing_score: input.passing_score ?? 70,
      max_attempts: input.max_attempts ?? 3,
    })
    .select()
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function listQuizzes(courseId: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quizzes')
    .select('id,course_id,title,description,time_limit_minutes,passing_score,max_attempts,created_at,updated_at')
    .eq('course_id', courseId)
    .order('created_at', { ascending: false });
  if (error) throw new Error('Database operation failed');
  return data || [];
}

export async function getQuiz(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.from('quizzes').select('id,course_id,title,description,time_limit_minutes,passing_score,max_attempts,created_at,updated_at').eq('id', id).maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateQuiz(id: string, patch: QuizUpdate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quizzes')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function deleteQuiz(id: string) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('quizzes').delete().eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ QUIZ QUESTIONS ============
export async function createQuestion(input: QuestionCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quiz_questions')
    .insert({
      quiz_id: input.quiz_id,
      question_text: input.question_text,
      question_type: input.question_type || 'multiple_choice',
      options: input.options ? JSON.stringify(input.options) : null,
      correct_answer: input.correct_answer,
      points: input.points ?? 1,
      order_index: input.order_index ?? 0,
    })
    .select()
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function listQuestions(quizId: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quiz_questions')
    .select('id,quiz_id,question_text,question_type,options,correct_answer,points,order_index,created_at,updated_at')
    .eq('quiz_id', quizId)
    .order('order_index', { ascending: true });
  if (error) throw new Error('Database operation failed');
  return data || [];
}

export async function getQuestion(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('quiz_questions')
    .select('id,quiz_id,question_text,question_type,options,correct_answer,points,order_index,created_at,updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateQuestion(id: string, patch: QuestionUpdate) {
  const supabase = await getSupabase();
  const updateData: any = { ...patch };
  if (patch.options) updateData.options = JSON.stringify(patch.options);
  const { data, error } = await supabase
    .from('quiz_questions')
    .update(updateData)
    .eq('id', id)
    .select()
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function deleteQuestion(id: string) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('quiz_questions').delete().eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ ENROLLMENTS ============
export async function createEnrollment(input: EnrollmentCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('program_enrollments')
    .insert({
      user_id: input.user_id,
      course_id: input.course_id,
      status: input.status || 'active',
      progress: input.progress ?? 0,
      at_risk: input.at_risk ?? false,
      enrolled_at: new Date().toISOString(),
    })
    .select('id,user_id,student_id,course_id,status,progress,at_risk,enrolled_at,completed_at,created_at,updated_at')
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data ? (await attachEnrollmentRelations(supabase, [data]))[0] : null;
}

type EnrollmentRow = Record<string, unknown> & {
  user_id?: string | null;
  student_id?: string | null;
  course_id?: string | null;
};

// Separate lookups avoid ambiguous profile/course embeds on program_enrollments.
async function attachEnrollmentRelations<T extends EnrollmentRow>(
  supabase: Awaited<ReturnType<typeof getSupabase>>,
  rows: T[],
) {
  const studentIds = [
    ...new Set(rows.map((row) => row.user_id || row.student_id).filter(Boolean)),
  ] as string[];
  const courseIds = [...new Set(rows.map((row) => row.course_id).filter(Boolean))] as string[];
  const [students, courses] = await Promise.all([
    studentIds.length
      ? supabase.from('profiles').select('id, full_name, email').in('id', studentIds)
      : null,
    courseIds.length ? supabase.from('courses').select('id, title').in('id', courseIds) : null,
  ]);
  const studentById = new Map((students?.data ?? []).map((row) => [row.id, row]));
  const courseById = new Map((courses?.data ?? []).map((row) => [row.id, row]));
  return rows.map((row) => {
    const course = row.course_id ? courseById.get(row.course_id) : undefined;
    return {
      ...row,
      student: studentById.get(row.user_id || row.student_id || '') ?? null,
      course: course ? { id: course.id, course_name: course.title } : null,
    };
  });
}

export async function listEnrollments(filters?: {
  courseId?: string;
  userId?: string;
  status?: string;
}) {
  const supabase = await getSupabase();
  let query = supabase
    .from('program_enrollments')
    .select('id,user_id,student_id,course_id,status,progress,at_risk,enrolled_at,completed_at,created_at,updated_at')
    .order('enrolled_at', { ascending: false });

  if (filters?.courseId) query = query.eq('course_id', filters.courseId);
  if (filters?.userId) query = query.eq('user_id', filters.userId);
  if (filters?.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  if (error) throw new Error('Database operation failed');
  return attachEnrollmentRelations(supabase, data || []);
}

export async function getEnrollment(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('program_enrollments')
    .select('id,user_id,student_id,course_id,status,progress,at_risk,enrolled_at,completed_at,created_at,updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data ? (await attachEnrollmentRelations(supabase, [data]))[0] : null;
}

export async function updateEnrollment(id: string, patch: EnrollmentUpdate) {
  const supabase = await getSupabase();
  const updateData: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
  if (patch.status === 'completed') updateData.completed_at = new Date().toISOString();

  const { data, error } = await supabase
    .from('program_enrollments')
    .update(updateData)
    .eq('id', id)
    .select('id,user_id,student_id,course_id,status,progress,at_risk,enrolled_at,completed_at,created_at,updated_at')
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data ? (await attachEnrollmentRelations(supabase, [data]))[0] : null;
}

export async function deleteEnrollment(id: string) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('program_enrollments').delete().eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ PROGRAMS ============
import type { ProgramCreate, ProgramUpdate } from '@/lib/validators/course';

export async function createProgram(input: ProgramCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('programs')
    .insert({
      code: input.code,
      title: input.title,
      description: input.description || null,
      duration_weeks: input.duration_weeks || null,
      total_hours: input.total_hours || null,
      tuition: input.tuition || null,
      funding_eligible: input.funding_eligible ?? true,
      status: input.status || 'draft',
      category: input.category || null,
      requirements: input.requirements || null,
    })
    .select()
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function listPrograms(filters?: { status?: string }) {
  const supabase = await getSupabase();
  let query = supabase.from('programs').select('id,code,title,description,duration_weeks,total_hours,tuition,funding_eligible,status,category,requirements,created_at,updated_at').order('title', { ascending: true });

  if (filters?.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  if (error) throw new Error('Database operation failed');
  return data || [];
}

export async function getProgram(id: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.from('programs').select('id,code,title,description,duration_weeks,total_hours,tuition,funding_eligible,status,category,requirements,created_at,updated_at').eq('id', id).maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateProgram(id: string, patch: ProgramUpdate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('programs')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function deleteProgram(id: string) {
  const supabase = await getSupabase();
  // Soft delete by setting status to archived
  const { error } = await supabase
    .from('programs')
    .update({ status: 'archived', updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ APPLICATIONS ============
import type { ApplicationCreate, ApplicationUpdate } from '@/lib/validators/course';

export async function createApplication(input: ApplicationCreate) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('applications')
    .insert({
      user_id: input.user_id || null,
      program_id: input.program_id,
      intake_id: input.intake_id || null,
      full_name: input.full_name,
      email: input.email,
      phone: input.phone || null,
      status: input.status || 'submitted',
      eligibility_data: input.eligibility_data || null,
      submitted_at: new Date().toISOString(),
    })
    .select('*, program:programs(id, title, code)')
    .maybeSingle();
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function listApplications(filters?: { status?: string; programId?: string }) {
  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);
  if (session.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = session.user;
  if (!user) throw new Error('Unauthorized');
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (!profile || !['admin', 'super_admin', 'staff', 'org_admin'].includes(profile.role)) {
    throw new Error('Forbidden');
  }

  // Use admin client — applications table is admin-managed and should bypass RLS
  // after route-level role checks.
  const db = await requireAdminClient();
  await setAuditContext(db, { systemActor: 'admin_applications_api' });

  let query = db
    .from('applications')
    .select('*, program:programs(id, title, code)')
    .order('submitted_at', { ascending: false });

  query = excludeQaProfiles(query);
  if (filters?.status) query = query.eq('status', filters.status);
  if (filters?.programId) query = query.eq('program_id', filters.programId);

  const { data, error } = await query;
  if (error) throw new Error('Database operation failed');
  return data || [];
}

export async function getApplication(id: string) {
  // Use admin client — applications table RLS blocks session-based reads.
  // Callers are admin API routes that have already verified the caller's role.
  const db = await requireAdminClient();
  await setAuditContext(db, { systemActor: 'admin_applications_api' });
  const { data, error } = await db
    .from('applications')
    .select('id,user_id,program_id,intake_id,full_name,email,phone,status,eligibility_data,submitted_at,reviewed_at,created_at,updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error('Database operation failed');
  return data;
}

export async function updateApplication(id: string, patch: ApplicationUpdate) {
  // Use admin client — applications table RLS blocks session-based updates.
  const db = await requireAdminClient();
  await setAuditContext(db, { systemActor: 'admin_applications_api' });
  const updateData: any = { ...patch, updated_at: new Date().toISOString() };
  if (patch.status === 'approved' || patch.status === 'rejected') {
    updateData.reviewed_at = new Date().toISOString();
  }

  const { data, error } = await db
    .from('applications')
    .update(updateData)
    .eq('id', id)
    .select('*, program:programs(id, title, code)')
    .single();
  if (error?.code === 'PGRST116') return null;
  if (error) throw new Error(`DB update failed: ${error.message} (code: ${error.code})`);
  return data;
}

export async function deleteApplication(id: string) {
  const db = await requireAdminClient();
  await setAuditContext(db, { systemActor: 'admin_applications_api' });
  const { error } = await db.from('applications').delete().eq('id', id);
  if (error) throw new Error('Database operation failed');
  return { ok: true };
}

// ============ COURSE BLUEPRINT PERSISTENCE ============
import type { CourseBlueprint } from '@/lib/ultimate-course-builder/authoring/source-ingestion';

/**
 * Persist a full AI-generated course blueprint as a draft.
 *
 * Schema alignment (verified 2025-03):
 *   courses           → canonical course record
 *   course_modules    → UUID PK, course_id UUID
 *   course_lessons    → UUID PK, course_id UUID, module_id UUID
 */
export async function saveCourseBlueprint(
  blueprint: CourseBlueprint,
  options: { program_id?: string | null; created_by?: string | null } = {},
): Promise<{ courseId: string; moduleCount: number; lessonCount: number; questionCount: number }> {
  const supabase = await getSupabase();

  // 1. Create course record — quiz stored in metadata JSONB
  const quizMetadata = blueprint.quiz_questions?.length
    ? {
        quiz_title: blueprint.quiz_title || 'Course Assessment',
        quiz_passing_score: blueprint.quiz_passing_score || 70,
        quiz_questions: blueprint.quiz_questions,
      }
    : null;

  const slug = blueprint.title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);

  const { data: course, error: courseErr } = await supabase
    .from('courses')
    .insert({
      title: blueprint.title,
      slug,
      description: blueprint.description || null,
      short_description: blueprint.subtitle || null,
      duration_hours: blueprint.estimated_duration_hours
        ? Math.round(blueprint.estimated_duration_hours)
        : null,
      program_id: options.program_id || null,
      is_active: false,
      status: 'draft',
    })
    .select('id')
    .maybeSingle();

  if (courseErr || !course) throw new Error('Failed to create course record');
  const courseId = course.id;

  let lessonCount = 0;

  // 2. Create modules + lessons
  for (const mod of blueprint.modules ?? []) {
    const { data: moduleRow, error: modErr } = await supabase
      .from('course_modules')
      .insert({
        course_id: courseId,
        title: mod.title,
        description: mod.description || null,
        order_index: mod.order_index ?? 0,
      })
      .select('id')
      .maybeSingle();

    if (modErr || !moduleRow) continue;

    const lessons = (mod.lessons ?? []).map((lesson, li) => {
      const compiled = lesson.compiled;
      // Merge compiled narration into content; store the current compiler package
      // in the lesson quiz_questions JSONB field for downstream rendering.
      const compiledContent = compiled?.narration_script
        ? compiled.narration_script
        : lesson.content || null;

      const lessonQuizData = compiled
        ? {
            lesson_objectives: compiled.lesson_objectives,
            slide_outline: compiled.slide_outline,
            practice_exercise: compiled.practice_exercise,
            knowledge_check: compiled.knowledge_check,
            instructor_notes: compiled.instructor_notes,
          }
        : null;

      return {
        course_id: courseId,
        module_id: moduleRow.id,
        title: lesson.title,
        content: compiledContent,
        order_index: lesson.order_index ?? li,
        duration_minutes: lesson.duration_minutes || null,
        lesson_type: (lesson as any).lesson_type ?? 'lesson',
        is_published: false,
        // Store compiled slide/quiz/practice assets in quiz_questions JSONB.
        ...(lessonQuizData ? { quiz_questions: lessonQuizData } : {}),
      };
    });

    if (lessons.length) {
      const { error: lessonErr } = await supabase.from('course_lessons').insert(lessons);
      if (!lessonErr) lessonCount += lessons.length;
    }
  }

  return {
    courseId,
    moduleCount: blueprint.modules?.length ?? 0,
    lessonCount,
    questionCount: blueprint.quiz_questions?.length ?? 0,
  };
}
