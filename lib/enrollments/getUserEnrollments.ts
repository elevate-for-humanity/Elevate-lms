import { syncHolderSecondaryAssignments } from '@/lib/program-holder/syllabus-course';
/**
 * Unified enrollment resolver for learner dashboards.
 *
 * Program access is sourced from program_enrollments. Direct course assignments
 * are sourced from course_enrollments and de-duplicated by course id.
 * Partner LMS access remains separate because it is a different delivery concern.
 * Retired enrollment aliases are intentionally not
 * queried here; compatibility surfaces must never become a second authority.
 */

import { resolveCourseIdFromDb } from '@/lib/course-builder/program-resolver';
import { OPERATIONAL_ENROLLMENT_STATUSES } from '@/lib/enrollment/enrollment-flow';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import {
  resolveDeliveryMode,
  getContinueLearningUrl,
  type DeliveryMode,
  type EnrollmentSource,
} from '@/lib/delivery/resolveDeliveryMode';

export type NormalizedEnrollment = {
  assignment_kind?: 'secondary';
  source_table: EnrollmentSource;
  enrollment_id: string;
  user_key: string;
  program_id: string | null;
  program_slug: string | null;
  program_title: string | null;
  course_id: string | null;
  course_title: string | null;
  course_description: string | null;
  duration_hours: number | null;
  provider_id: string | null;
  provider_name: string | null;
  status: string;
  progress: number;
  delivery_mode: DeliveryMode;
  inferred_delivery_mode: boolean;
  continue_url: string;
  created_at: string;
  updated_at: string | null;
  /** Published lesson count for the linked internal course (null when not applicable). */
  published_lessons?: number | null;
  /**
   * True when course_id was inferred from the enrollment's program (the
   * program resolver's pick) rather than stored on an enrollment record.
   * Learner surfaces that present "the learner's course" must rank an
   * inferred course below any course the learner is actually enrolled in —
   * see lib/learner/hero-course.ts.
   */
  course_inferred?: boolean;
  /**
   * Whether the learner can actually start learning: an internal course with
   * zero published lessons is NOT ready, even when an explicit course_id was
   * assigned to the enrollment (explicit assignments bypass the published-
   * lessons requirement in the program resolver). Partner/external delivery
   * is always treated as ready — that content is not ours to verify.
   */
  course_ready?: boolean;
  /**
   * program_enrollments.orientation_completed_at — orientation evidence
   * written by the LMS orientation action. Learner surfaces pass it to
   * resolveOrientationStep so an orientation completed on the enrollment
   * reads complete everywhere. Null for non-program enrollment sources.
   */
  orientation_completed_at?: string | null;
  /**
   * The learner's real activity in this enrollment's course, aggregated
   * from lesson_progress (Dec 17, 2026): lessons opened, lessons
   * completed, and the most recent lesson timestamp. Learner hero /
   * Continue Learning selection ranks by this activity within a tier —
   * enrollment updated_at is an administrative timestamp (assignment,
   * backfill, and status writes touch it) and must never by itself move
   * a learner to a course she has not started. Undefined when the
   * activity read failed; selection then falls back to recency.
   */
  activity_lessons_touched?: number;
  activity_lessons_completed?: number;
  last_activity_at?: string | null;
};

export type EnrollmentQueryResult = {
  enrollments: NormalizedEnrollment[];
  error: string | null;
};

const operationalStatuses = new Set<string>(OPERATIONAL_ENROLLMENT_STATUSES);

/**
 * Learner-facing visibility for DIRECT course enrollments (Dec 24, 2026):
 * the course_enrollments loop below used to emit every row regardless of
 * status, so a REVOKED enrollment rendered as a course card with a working
 * Continue button on the dashboard workspace and My Courses (the Kimberly
 * Pritchett / Alta Jennings phantom-course defect). Dead direct
 * enrollments — revoked (incl. any row carrying revoked_at), withdrawn,
 * cancelled, inactive — are now filtered out of the learner-facing
 * results; they stay visible to admin/history surfaces that read the
 * tables directly. Program enrollments are NOT filtered here by design:
 * an ineligible program row is retained with its status destination
 * (course_id null, continue to the dashboard) per the pinned contract in
 * direct-course-program-context. Live statuses mirror
 * getActiveEnrollments plus 'completed' (a finished course stays on the
 * learner's own record).
 */
const learnerVisibleStatuses = new Set<string>([
  ...OPERATIONAL_ENROLLMENT_STATUSES,
  'pending',
  'completed',
]);

function isLearnerVisibleEnrollment(status: string | null | undefined, revokedAt?: string | null): boolean {
  if (revokedAt) return false;
  return learnerVisibleStatuses.has(String(status || 'active').toLowerCase());
}

type ProgramRow = {
  id: string;
  slug: string | null;
  name: string | null;
  title: string | null;
  delivery_mode: DeliveryMode | null;
};

type CourseRow = {
  id: string;
  program_id?: string | null;
  title: string | null;
  course_name: string | null;
  description: string | null;
  short_description: string | null;
  duration_hours: number | null;
  metadata?: { assignment_kind?: string } | null;
};

export async function getUserEnrollments(userId: string): Promise<EnrollmentQueryResult> {
  const supabase = await createClient();
  if (!supabase) return { enrollments: [], error: 'Database not configured' };
  // Shared session resolution: an expired access token with a valid
  // refresh token must not report an enrolled student as unauthorized
  // with zero enrollments.
  const session = await getVerifiedUser(supabase);
  if (session.status !== 'authenticated' || !session.user) {
    return { enrollments: [], error: 'Unauthorized' };
  }
  const user = session.user;
  const isPreview = user.id !== userId;
  if (isPreview) {
    const adminDb = await requireAdminClient();
    const { data: actor } = await adminDb.from('profiles').select('role').eq('id', user.id).maybeSingle();
    const selected = await resolvePortalPreviewSubject(adminDb, user.id);
    if (!['admin', 'super_admin'].includes(String(actor?.role || '')) || !selected.previewing || selected.userId !== userId)
      return { enrollments: [], error: 'Unauthorized' };
  }
  const reader = isPreview ? await requireAdminClient() : supabase;

  const results: NormalizedEnrollment[] = [];

  const { data: programEnrollments, error: programEnrollmentError } = await reader
    .from('program_enrollments')
    .select(
      'id,user_id,student_id,course_id,program_id,program_holder_id,program_slug,title,description,status,revoked_at,progress_percent,orientation_completed_at,created_at,updated_at',
    )
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    // Deterministic source order: downstream `.find` picks must never depend
    // on the database's unspecified row order.
    .order('created_at', { ascending: false })
    .order('id', { ascending: true });

  if (programEnrollmentError) {
    return { enrollments: [], error: programEnrollmentError.message };
  }

  const programIds = [
    ...new Set((programEnrollments ?? []).map((row) => row.program_id).filter(Boolean)),
  ] as string[];
  const programHolderIds = [...new Set((programEnrollments ?? []).map((row) => row.program_holder_id).filter(Boolean))] as string[];

  const [programResult, holderResult] = await Promise.all([
    programIds.length
      ? reader
          .from('programs')
          .select('id,slug,name,title,delivery_mode')
          .in('id', programIds)
      : Promise.resolve({ data: [] as ProgramRow[], error: null }),
    programHolderIds.length
      ? (await requireAdminClient()).from('program_holders').select('id,name,organization_name').in('id', programHolderIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (programResult.error) {
    return { enrollments: [], error: programResult.error.message };
  }

  const programsById = new Map<string, ProgramRow>(
    ((programResult.data ?? []) as ProgramRow[]).map((program) => [program.id, program]),
  );
  // Some active learners are assigned through their program rather than an individual course.
  // Resolve each eligible program once, using the same published-course lookup as the dashboard.
  const lookups = new Map<string, Promise<string | null>>();
  const assignments = await Promise.all((programEnrollments ?? []).map(async (row) => {
    const program = programsById.get(row.program_id);
    const slug = program?.slug || row.program_slug;
    if (row.course_id || row.revoked_at || !operationalStatuses.has(row.status) ||
        !row.program_id || !slug || program?.delivery_mode === 'partner') {
      return { row, courseId: row.course_id ?? null };
    }
    let lookup = lookups.get(row.program_id);
    if (!lookup) {
      lookup = resolveCourseIdFromDb(reader, slug, 'learner', row.program_id);
      lookups.set(row.program_id, lookup);
    }
    return { row, courseId: await lookup };
  }));
  const courseIds = [...new Set(assignments.map(({ courseId }) => courseId).filter(Boolean))] as string[];
  const courseResult = courseIds.length
    ? await reader.from('courses')
      .select('id,title,course_name,description,short_description,duration_hours,metadata,program_id')
      .in('id', courseIds)
    : { data: [] as CourseRow[], error: null };
  if (courseResult.error) return { enrollments: [], error: courseResult.error.message };
  const coursesById = new Map<string, CourseRow>(
    ((courseResult.data ?? []) as CourseRow[]).map((course) => [course.id, course]),
  );
  const holdersById = new Map<string, any>((holderResult.data ?? []).map((holder: any) => [holder.id, holder]));

  const inferredAssignments = new Set<string>();
  for (const { row, courseId } of assignments) {
    const program = row.program_id ? programsById.get(row.program_id) ?? null : null;
    const course = courseId ? coursesById.get(courseId) ?? null : null;
    const holder = row.program_holder_id ? holdersById.get(row.program_holder_id) ?? null : null;
    const { mode, inferred } = resolveDeliveryMode('program_enrollments', program);
    const userKey = row.user_id || row.student_id;
    if (!userKey) continue;

    const enrollment: NormalizedEnrollment = {
      source_table: 'program_enrollments',
      enrollment_id: row.id,
      user_key: userKey,
      program_id: row.program_id ?? null,
      program_slug: program?.slug ?? row.program_slug ?? null,
      program_title:
        program?.title ?? program?.name ?? row.title ?? (row.program_slug ? formatProgramSlug(row.program_slug) : null),
      course_id: courseId,
      course_inferred: !row.course_id && Boolean(courseId),
      course_title: course?.title ?? course?.course_name ?? null,
      course_description: course?.description ?? course?.short_description ?? row.description ?? null,
      duration_hours: course?.duration_hours ?? null,
      provider_id: row.program_holder_id ?? null,
      provider_name: holder?.organization_name ?? holder?.name ?? null,
      status: row.status || 'active',
      progress: Number(row.progress_percent ?? 0),
      delivery_mode: mode,
      inferred_delivery_mode: inferred,
      continue_url: '',
      created_at: row.created_at,
      updated_at: row.updated_at ?? null,
      orientation_completed_at: row.orientation_completed_at ?? null,
    };
    enrollment.continue_url = getContinueLearningUrl(mode, enrollment);
    if (!row.course_id && courseId) inferredAssignments.add(row.id);
    results.push(enrollment);
  }

  // Reconcile supplemental access only after verifying this learner or secured preview.
  try { await syncHolderSecondaryAssignments(await requireAdminClient(), userId); }
  catch { return { enrollments: results, error: 'Secondary syllabus assignments could not be synchronized.' }; }
  const { data: courseEnrollments, error: courseEnrollmentError } = await reader
    .from('course_enrollments')
    .select('id,student_id,course_id,status,revoked_at,progress,created_at,updated_at')
    .eq('student_id', userId);

  if (courseEnrollmentError) return { enrollments: results, error: courseEnrollmentError.message };

  const directCourseIds = [...new Set((courseEnrollments ?? []).map((row) => row.course_id).filter(Boolean))] as string[];
  const missingCourseIds = directCourseIds.filter((id) => !coursesById.has(id));
  if (missingCourseIds.length) {
    const { data: directCourses, error: directCoursesError } = await reader
      .from('courses')
      .select('id,title,course_name,description,short_description,duration_hours,metadata,program_id')
      .in('id', missingCourseIds);
    if (directCoursesError) return { enrollments: results, error: directCoursesError.message };
    for (const course of (directCourses ?? []) as CourseRow[]) coursesById.set(course.id, course);
  }

  // Course-only enrollments retain their source; inherit catalog context for guidance.
  const directProgramIds = [...new Set(directCourseIds.map(id => coursesById.get(id)?.program_id)
    .filter((id): id is string => Boolean(id)))].filter(id => !programsById.has(id));
  if (directProgramIds.length) {
    const associatedPrograms = await reader.from('programs')
      .select('id,slug,name,title,delivery_mode').in('id', directProgramIds);
    if (associatedPrograms.error) return { enrollments: results, error: associatedPrograms.error.message };
    for (const program of (associatedPrograms.data ?? []) as ProgramRow[]) programsById.set(program.id, program);
  }
  // When a newly resolved program card replaces a direct course card, retain the learner's
  // stored course progress even if the program-level progress has a different value.
  const directProgress = new Map((courseEnrollments ?? [])
    .filter(row => row.course_id && !row.revoked_at && row.progress != null &&
      (operationalStatuses.has(row.status) || row.status === 'completed'))
    .map(row => [row.course_id, Number(row.progress)] as const));
  for (const item of results) {
    if (inferredAssignments.has(item.enrollment_id) && item.course_id && directProgress.has(item.course_id)) {
      item.progress = directProgress.get(item.course_id)!;
    }
  }
  const representedCourseIds = new Set(results.map((item) => item.course_id).filter(Boolean));
  for (const row of courseEnrollments ?? []) {
    if (!isLearnerVisibleEnrollment(row.status, row.revoked_at)) continue;
    if (!row.course_id || representedCourseIds.has(row.course_id)) continue;
    const course = coursesById.get(row.course_id) ?? null;
    // Course row deleted: never emit a ghost "Course assignment pending" card.
    if (!course) continue;
    const program = course?.program_id ? programsById.get(course.program_id) : null;
    results.push({
      ...(course?.metadata?.assignment_kind === 'secondary' ? { assignment_kind: 'secondary' as const } : {}),
      source_table: 'course_enrollments', enrollment_id: row.id, user_key: row.student_id,
      program_id: course?.program_id ?? null, program_slug: program?.slug ?? null,
      program_title: program?.title ?? program?.name ?? null, course_id: row.course_id,
      course_inferred: false,
      course_title: course?.title ?? course?.course_name ?? null,
      course_description: course?.description ?? course?.short_description ?? null,
      duration_hours: course?.duration_hours ?? null, provider_id: null, provider_name: null,
      status: row.status || 'active', progress: Number(row.progress ?? 0), delivery_mode: 'internal',
      inferred_delivery_mode: false, continue_url: `/lms/courses/${row.course_id}`,
      created_at: row.created_at, updated_at: row.updated_at ?? null,
    });
    representedCourseIds.add(row.course_id);
  }

  const { data: partnerEnrollments, error: partnerError } = await reader
    .from('partner_lms_enrollments')
    .select(
      'id,student_id,course_id,provider_id,status,progress_percentage,enrolled_at,created_at,updated_at,metadata',
    )
    .eq('student_id', userId);

  if (partnerError) {
    return { enrollments: results, error: partnerError.message };
  }

  const partnerCourseIds = [...new Set((partnerEnrollments ?? []).map((row) => row.course_id).filter((id): id is string => Boolean(id)))];
  const partnerProviderIds = [...new Set((partnerEnrollments ?? []).map((row) => row.provider_id).filter((id): id is string => Boolean(id)))];
  const [partnerCoursesResult, partnerProvidersResult] = await Promise.all([
    partnerCourseIds.length
      ? supabase.from('partner_lms_courses').select('id,course_name,course_description,description,duration_hours').in('id', partnerCourseIds)
      : Promise.resolve({ data: [], error: null }),
    partnerProviderIds.length
      ? supabase.from('partner_lms_providers').select('id,provider_name,website_url').in('id', partnerProviderIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const partnerCoursesById = new Map<string, any>(
    (partnerCoursesResult.data ?? []).map((course: any) => [course.id, course]),
  );
  const partnerProvidersById = new Map<string, any>(
    (partnerProvidersResult.data ?? []).map((provider: any) => [provider.id, provider]),
  );

  const internalFallbackCourseIds = partnerCourseIds.filter((id) => !partnerCoursesById.has(id) && !coursesById.has(id));
  if (internalFallbackCourseIds.length) {
    const { data: partnerCourseFallbacks } = await reader
      .from('courses')
      .select('id,title,course_name,description,short_description,duration_hours,metadata,program_id')
      .in('id', internalFallbackCourseIds);
    for (const course of (partnerCourseFallbacks ?? []) as CourseRow[]) coursesById.set(course.id, course);
  }

  for (const row of partnerEnrollments ?? []) {
    if (!isLearnerVisibleEnrollment(row.status)) continue;
    const course = row.course_id ? partnerCoursesById.get(row.course_id) ?? null : null;
    const provider = row.provider_id ? partnerProvidersById.get(row.provider_id) ?? null : null;
    const internalCourse = row.course_id ? coursesById.get(row.course_id) ?? null : null;
    const { mode, inferred } = resolveDeliveryMode('partner_lms_enrollments', null);
    const enrollment: NormalizedEnrollment = {
      source_table: 'partner_lms_enrollments',
      enrollment_id: row.id,
      user_key: row.student_id,
      program_id: null,
      program_slug: null,
      program_title: course?.course_name || internalCourse?.title || internalCourse?.course_name || (row.metadata as any)?.credential || null,
      course_id: row.course_id || course?.id || null,
      course_inferred: false,
      course_title: course?.course_name || internalCourse?.title || internalCourse?.course_name || (row.metadata as any)?.credential || null,
      course_description: course?.course_description || course?.description || internalCourse?.description || internalCourse?.short_description || null,
      duration_hours: course?.duration_hours ?? internalCourse?.duration_hours ?? null,
      provider_id: row.provider_id || provider?.id || null,
      provider_name: provider?.provider_name || null,
      status: row.status || 'active',
      progress: Number(row.progress_percentage ?? 0),
      delivery_mode: mode,
      inferred_delivery_mode: inferred,
      continue_url: '',
      created_at: row.enrolled_at || row.created_at,
      updated_at: row.updated_at,
    };
    enrollment.continue_url = getContinueLearningUrl(mode, enrollment);
    results.push(enrollment);
  }

  // Readiness enrichment: count published lessons for every linked internal
  // course so learner surfaces never present a course with zero published
  // lessons as "Ready to begin" (an archived course with 63 unpublished
  // lessons was presented as ACTIVE/ready to a learner this way).
  const internalCourseIds = [
    ...new Set(
      results
        .filter((item) => item.course_id && item.delivery_mode !== 'partner')
        .map((item) => item.course_id as string),
    ),
  ];
  if (internalCourseIds.length) {
    // The learner's RLS session can see only released lessons. For each authorized
    // enrollment, count published lessons without retrieving their content.
    const catalog = await requireAdminClient();
    const entries = await Promise.all(internalCourseIds.map(async (courseId) => {
      const [published, available] = await Promise.all([
        catalog.from('course_lessons').select('id', { count: 'exact', head: true })
          .eq('course_id', courseId).eq('is_published', true),
        isPreview ? Promise.resolve(null) : supabase.from('course_lessons')
          .select('id', { count: 'exact', head: true }).eq('course_id', courseId).eq('is_published', true),
      ]);
      return [courseId, { published, available }] as const;
    }));
    const byCourse = new Map(entries);
    for (const item of results) {
      if (!item.course_id) continue;
      if (item.delivery_mode === 'partner') {
        item.published_lessons = null;
        item.course_ready = true;
      } else {
        const counts = byCourse.get(item.course_id);
        item.published_lessons = counts?.published.error ? null : counts?.published.count ?? null;
        const visible = counts?.available;
        item.course_ready = visible && !visible.error && visible.count !== null ? visible.count > 0 : undefined;
      }
    }

    // Activity enrichment (Dec 17, 2026): aggregate the learner's real
    // lesson activity per course so hero / Continue Learning selection
    // can rank by the course the learner actually started and worked in,
    // not by whichever enrollment row an administrative write touched
    // most recently. A failed read degrades to no activity fields —
    // selection then falls back to the previous recency order instead of
    // stranding the dashboard.
    const { data: activityRows, error: activityError } = await reader
      .from('lesson_progress')
      .select('course_id, completed, updated_at')
      .eq('user_id', userId)
      .in('course_id', internalCourseIds);
    if (!activityError && activityRows) {
      const activityByCourse = new Map<
        string,
        { touched: number; completed: number; lastActivityAt: string | null }
      >();
      for (const row of activityRows as {
        course_id: string;
        completed: boolean | null;
        updated_at: string | null;
      }[]) {
        if (!row.course_id) continue;
        const entry = activityByCourse.get(row.course_id) ?? {
          touched: 0,
          completed: 0,
          lastActivityAt: null,
        };
        entry.touched += 1;
        if (row.completed === true) entry.completed += 1;
        if (
          row.updated_at &&
          (!entry.lastActivityAt || row.updated_at > entry.lastActivityAt)
        ) {
          entry.lastActivityAt = row.updated_at;
        }
        activityByCourse.set(row.course_id, entry);
      }
      for (const item of results) {
        if (!item.course_id) continue;
        const activity = activityByCourse.get(item.course_id);
        if (!activity) continue;
        item.activity_lessons_touched = activity.touched;
        item.activity_lessons_completed = activity.completed;
        item.last_activity_at = activity.lastActivityAt;
      }
    }
  }

  results.sort((a, b) => Number(a.assignment_kind === 'secondary') - Number(b.assignment_kind === 'secondary') || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return { enrollments: results, error: null };
}

function formatProgramSlug(slug: string): string {
  return slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export async function getActiveEnrollments(userId: string): Promise<EnrollmentQueryResult> {
  const result = await getUserEnrollments(userId);
  if (result.error) return result;

  const activeStatuses = new Set(['active', 'enrolled', 'in_progress', 'pending']);
  return {
    enrollments: result.enrollments.filter((enrollment) =>
      activeStatuses.has(enrollment.status.toLowerCase()),
    ),
    error: null,
  };
}
