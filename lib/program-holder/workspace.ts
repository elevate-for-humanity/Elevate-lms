import { programHolderReferralsReady } from './referral-readiness';
import { dedupeApplicantRows } from './applicant-assignment';
import { resolveProgramAssignmentsForHolder } from '@/lib/auth/require-program-holder';
import type { LearningMaterial } from '@/components/lms/AssignedLearningMaterials';
import { loadHolderOnlineStudy } from './online-study';
import { loadHolderExitReports } from './exit-reports';
import { curriculumProgress } from './curriculum-progress';
import { loadApprovedSchoolApplicants } from './school-applicants';
import { after } from 'next/server';
import { ensureProgramHolderQuickBooksContractor } from '@/lib/integrations/quickbooks-program-holder-contractor';
import { logger } from '@/lib/logger';
import { submittedTrainingHours, verifiedTrainingForEnrollment } from './verified-hours';
import { hasActiveProgramEnrollment, learnerProfileId, learnerProgramKey } from './enrollment-identity';
import { holderCredentialStatus, holderTrainingEvidenceStatus, holderTrainingRecord } from './student-training';
import { studentContactProjection } from './contact-privacy';
import { isIsolatedQaProgramHolderRosterContext, isLearnerRosterProfile } from './roster-eligibility';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { calculateDistanceMiles, geocodeAddress, isGeocodingResult } from '@/lib/geo/geocode';
import {
  buildEnrollmentLessonDetail,
  type CourseModuleNode,
  type CourseStructure,
  type HolderEnrollmentLessonDetail,
} from './lesson-detail';
import { computePace, resolveEnrollmentStartDate, type PaceComputation } from './pace';

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
function settled<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error): Settled<T> => ({ ok: false, error }),
  );
}
function unwrapSettled<T>(outcome: Settled<T>): T {
  // The repo typechecks with strict:false, where boolean-discriminant
  // narrowing is inert — discriminate by property presence instead.
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
}

// dedupeApplicantRows lives with the identity keys it is built on, in
// applicant-assignment.ts; re-exported here for existing callers.
export { dedupeApplicantRows } from './applicant-assignment';

async function loadTrainingRows(
  readPage: (start: number, end: number) => PromiseLike<{ data: any[] | null; error: any }>,
) {
  const rows: any[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await readPage(offset, offset + pageSize - 1);
    if (error) return { data: [], error };
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return { data: rows, error: null };
  }
}


/**
 * Lesson drill-down + weekly pace for the Students section (Phases 2–3).
 * Section-scoped: the caller runs this only when the roster group is
 * loaded, and every query is limited to the roster's own enrollments,
 * programs and courses. lesson_progress is keyed by the learner's auth
 * user id (see lesson-detail.ts for the pinned keying evidence); rows are
 * fetched for both enrollment id columns and deduped per lesson by the
 * pure builder.
 */
export async function loadHolderStudentLessonDetails(
  db: any,
  enrolledRoster: any[],
  programIds: string[],
  rosterHolderIds: string[],
): Promise<Record<string, HolderStudentLessonDetail>> {
  const details: Record<string, HolderStudentLessonDetail> = {};
  const enrollmentIds = enrolledRoster.map((row: any) => row.id).filter(Boolean);
  if (!enrollmentIds.length) return details;

  const [linksRes, targetsRes] = await Promise.all([
    programIds.length
      ? db.from('program_courses').select('program_id,course_id').in('program_id', programIds)
      : Promise.resolve({ data: [], error: null }),
    db
      .from('holder_student_pace_targets')
      .select('program_holder_id,enrollment_id,lessons_per_week')
      .in('program_holder_id', rosterHolderIds)
      .in('enrollment_id', enrollmentIds),
  ]);
  if (linksRes.error) throw new Error('Program Holder lesson courses could not load.');
  // Pace targets are an enhancement on top of the drill-down: if the
  // table is not migrated yet, targets read as unset (system default)
  // instead of failing the whole Students section.
  const targetByEnrollment = new Map<string, number>();
  if (targetsRes.error) {
    logger.warn('[program-holder] pace targets unavailable; using system defaults');
  } else {
    for (const row of targetsRes.data ?? []) {
      const value = Number(row.lessons_per_week);
      if (row.enrollment_id && Number.isFinite(value) && value > 0) {
        targetByEnrollment.set(row.enrollment_id, value);
      }
    }
  }

  const courseIdsByProgram = new Map<string, string[]>();
  for (const link of linksRes.data ?? []) {
    if (!link.course_id) continue;
    const list = courseIdsByProgram.get(link.program_id) ?? [];
    if (!list.includes(link.course_id)) list.push(link.course_id);
    courseIdsByProgram.set(link.program_id, list);
  }
  // Course progress must be calculated from the actual learner course enrollment,
  // not every course linked to the program. Reject ambiguous identity pairs.
  const learnerIds = [...new Set(enrolledRoster.map((row: any) => learnerProfileId(row)).filter((id): id is string => Boolean(id)))];
  const enrolledCourses = learnerIds.length ? await loadTrainingRows((start, end) =>
    db.from('course_enrollments').select('student_id,course_id,status').in('student_id', learnerIds)
      .in('status', ['active', 'completed']).is('revoked_at', null).order('student_id').order('course_id').range(start, end)
  ) : {data: [], error: null};
  if (enrolledCourses.error) throw new Error('Assigned learner courses could not load.');
  const enrolledCourseIdsByLearner = new Map<string, Set<string>>();
  for (const row of enrolledCourses.data ?? []) {
    if (!row.student_id || !row.course_id) continue;
    const list = enrolledCourseIdsByLearner.get(row.student_id) ?? new Set<string>();
    list.add(row.course_id);
    enrolledCourseIdsByLearner.set(row.student_id, list);
  }
  const courseIdsFor = (enrollment: any): string[] => {
    const ids: string[] = [];
    const add = (id: unknown) => {
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
    };
    add(enrollment.course_id);
    for (const id of courseIdsByProgram.get(enrollment.program_id) ?? []) add(id);
    const learner = learnerProfileId(enrollment);
    const assigned = learner ? enrolledCourseIdsByLearner.get(learner) : undefined;
    return ids.filter(id => assigned?.has(id));
  };
  const allCourseIds = [...new Set(enrolledRoster.flatMap(courseIdsFor))];

  const structures = new Map<string, CourseStructure>();
  let progressRows: any[] = [];
  if (allCourseIds.length) {
    const [coursesRes, modulesRes, lessonsRes] = await Promise.all([
      db.from('courses').select('id,title').in('id', allCourseIds),
      db
        .from('course_modules')
        .select('id,course_id,title,order_index')
        .in('course_id', allCourseIds)
        .eq('is_published', true)
        .order('order_index'),
      db
        .from('course_lessons')
        .select('id,course_id,module_id,title,order_index')
        .in('course_id', allCourseIds)
        .eq('is_published', true)
        .order('order_index'),
    ]);
    if (coursesRes.error || modulesRes.error || lessonsRes.error) {
      throw new Error('Program Holder lesson detail could not load.');
    }
    const titleByCourse = new Map<string, string>(
      (coursesRes.data ?? []).map((course: any) => [course.id, course.title || 'Course']),
    );
    for (const courseId of allCourseIds) {
      const courseModules = (modulesRes.data ?? []).filter((row: any) => row.course_id === courseId);
      const courseLessons = (lessonsRes.data ?? []).filter((row: any) => row.course_id === courseId);
      const moduleIds = new Set(courseModules.map((row: any) => row.id));
      const toNode = (lesson: any) => ({ lessonId: lesson.id, title: lesson.title || 'Lesson' });
      const modules: CourseModuleNode[] = courseModules
        .map((module: any) => ({
          moduleId: module.id as string | null,
          title: module.title || 'Module',
          lessons: courseLessons.filter((lesson: any) => lesson.module_id === module.id).map(toNode),
        }))
        .filter((module: CourseModuleNode) => module.lessons.length > 0);
      const orphanLessons = courseLessons.filter(
        (lesson: any) => !lesson.module_id || !moduleIds.has(lesson.module_id),
      );
      if (orphanLessons.length) {
        modules.push({ moduleId: null, title: 'Course lessons', lessons: orphanLessons.map(toNode) });
      }
      structures.set(courseId, {
        courseId,
        title: titleByCourse.get(courseId) || 'Course',
        modules,
      });
    }

    if (learnerIds.length) {
      const progress = await loadTrainingRows((start, end) =>
        db
          .from('lesson_progress')
          .select(
            'user_id,course_id,lesson_id,completed,completed_at,last_watched,time_spent_seconds,updated_at',
          )
          .in('user_id', learnerIds)
          .in('course_id', allCourseIds)
          .order('user_id')
          .order('lesson_id')
          .range(start, end),
      );
      if (progress.error) throw new Error('Program Holder lesson progress could not load.');
      progressRows = progress.data;
    }
  }

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  for (const enrollment of enrolledRoster) {
    const courses = courseIdsFor(enrollment)
      .map((id) => structures.get(id))
      .filter((course): course is CourseStructure => Boolean(course));
    const totalLessons = courses.reduce(
      (sum, course) => sum + course.modules.reduce((acc, module) => acc + module.lessons.length, 0),
      0,
    );
    const paceTargetLessonsPerWeek = targetByEnrollment.get(enrollment.id) ?? null;
    const pace = computePace({
      totalLessons,
      holderLessonsPerWeek: paceTargetLessonsPerWeek,
      startDate: resolveEnrollmentStartDate(enrollment),
      today,
    });
    const detail = buildEnrollmentLessonDetail({
      enrollment: { ...enrollment, user_id: learnerProfileId(enrollment), student_id: null },
      courses,
      progressRows,
      weekWindow: pace.currentWeekWindow,
    });
    details[enrollment.id] = { ...detail, paceTargetLessonsPerWeek, pace };
  }
  return details;
}

// Syllabus generated live from the actual course structure (modules,
// lessons, objectives) — never a stored copy that can drift from what
// learners and apprentices see.
export type HolderCourseSyllabus = {
  courseId: string;
  programId: string | null;
  title: string;
  href: string;
  modules: {
    title: string;
    lessons: { title: string; durationMinutes: number | null; objectives: string[] }[];
  }[];
};

/** Lesson drill-down (Phase 2) + weekly pace (Phase 3) for one enrollment. */
export type HolderStudentLessonDetail = HolderEnrollmentLessonDetail & {
  /** Holder-set lessons/week for this enrollment; null = system default. */
  paceTargetLessonsPerWeek: number | null;
  pace: PaceComputation;
};

export type ProgramHolderWorkspace = {
  mode: 'admin' | 'holder';
  holder: any | null;
  profile: any | null;
  programs: any[];
  enrollments: any[];
  studentLessonDetails: Record<string, HolderStudentLessonDetail>;
  schoolApplicants: any[];
  upcomingEnrollments: any[];
  applicants: any[];
  convertedStudents: any[];
  hours: any[];
  onlineStudySessions?: any[];
  documents: any[];
  reports: any[];
  testingReports?: any[];
  courseAssignments: any[];
  learningMaterials?: { courses: LearningMaterial[]; workbooks: LearningMaterial[]; error?: string };
  courseSyllabi?: HolderCourseSyllabus[];
  payoutProfile: any | null;
  payoutSchedules: any[];
  notificationPreferences: any | null;
  acknowledgements: any[];
  imageReleaseConsent: any | null;
  contactAccessGranted: boolean;
  requiresEnchantedHeartsTerms: boolean;
  phoneLine: {
    id: string;
    e164: string;
    label: string;
    extension: string | null;
    status: string;
  } | null;
};

type RegionalLocation = { latitude: number; longitude: number };

const GARY_REGIONAL_CITY_CENTERS: Record<string, RegionalLocation> = {
  gary: { latitude: 41.5934, longitude: -87.3464 },
  hammond: { latitude: 41.5834, longitude: -87.5 },
  merrillville: { latitude: 41.4828, longitude: -87.3328 },
  merrilville: { latitude: 41.4828, longitude: -87.3328 },
  chicago: { latitude: 41.8781, longitude: -87.6298 },
  chesterton: { latitude: 41.6106, longitude: -87.0642 },
  'crown point': { latitude: 41.4169, longitude: -87.3653 },
  dyer: { latitude: 41.4942, longitude: -87.5217 },
  'east chicago': { latitude: 41.6392, longitude: -87.4548 },
  griffith: { latitude: 41.5284, longitude: -87.4237 },
  griff: { latitude: 41.5284, longitude: -87.4237 },
  hebron: { latitude: 41.3186, longitude: -87.2003 },
  highland: { latitude: 41.5536, longitude: -87.4517 },
  hobart: { latitude: 41.5323, longitude: -87.255 },
  'lake station': { latitude: 41.575, longitude: -87.2389 },
  munster: { latitude: 41.5645, longitude: -87.5125 },
  portage: { latitude: 41.5759, longitude: -87.1761 },
  schererville: { latitude: 41.4789, longitude: -87.4548 },
  'st john': { latitude: 41.45, longitude: -87.47 },
  'cedar lake': { latitude: 41.3648, longitude: -87.4411 },
  valparaiso: { latitude: 41.4731, longitude: -87.0611 },
  'michigan city': { latitude: 41.7075, longitude: -86.895 },
  'la porte': { latitude: 41.6111, longitude: -86.7225 },
  'new buffalo': { latitude: 41.7939, longitude: -86.7439 },
  'calumet city': { latitude: 41.6156, longitude: -87.5295 },
  lansing: { latitude: 41.5648, longitude: -87.5389 },
  dolton: { latitude: 41.6389, longitude: -87.6073 },
  harvey: { latitude: 41.61, longitude: -87.6467 },
  homewood: { latitude: 41.5573, longitude: -87.6656 },
  matteson: { latitude: 41.5039, longitude: -87.7131 },
  midlothian: { latitude: 41.6253, longitude: -87.7175 },
  'oak park': { latitude: 41.885, longitude: -87.7845 },
  'tinley park': { latitude: 41.5734, longitude: -87.7845 },
  whiting: { latitude: 41.6798, longitude: -87.4945 },
};

function getGaryRegionalCityCenter(city: unknown): RegionalLocation | null {
  if (typeof city !== 'string') return null;
  const normalized = city.trim().toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ');
  return GARY_REGIONAL_CITY_CENTERS[normalized] ?? null;
}

/** Canonical, holder-scoped data contract shared by every Program Holder page. */
export async function getProgramHolderWorkspace(): Promise<ProgramHolderWorkspace> {
  const ctx = await requireProgramHolder();
  return buildProgramHolderWorkspace(ctx, false);
}

/** Hours-page variant: also loads the hands-on training clocks (online study). */
export async function getProgramHolderWorkspaceWithOnlineStudy(): Promise<ProgramHolderWorkspace> {
  const ctx = await requireProgramHolder();
  return buildProgramHolderWorkspace(ctx, true);
}

/**
 * Section-scoped loading (Dec 7, 2026 sweep fix, F9): every holder section
 * used to run the FULL workspace build (~25 queries incl. paginated hour /
 * progress / credential loads), so tabs took 10–45s even when the section
 * renders one slice. A section now loads only the query groups it renders
 * (see workspace-sections.ts for the map); unloaded groups return the empty
 * admin-mode shape, so rendering behavior is unchanged.
 */
export type { ProgramHolderWorkspaceGroup } from './workspace-sections';
export { ALL_WORKSPACE_GROUPS, WORKSPACE_SECTION_GROUPS } from './workspace-sections';
import {
  ALL_WORKSPACE_GROUPS,
  WORKSPACE_SECTION_GROUPS,
  type ProgramHolderWorkspaceGroup,
} from './workspace-sections';

export async function getProgramHolderWorkspaceForSection(
  section: string,
  opts: { onlineStudy?: boolean } = {},
): Promise<ProgramHolderWorkspace> {
  const ctx = await requireProgramHolder();
  const groups = new Set(WORKSPACE_SECTION_GROUPS[section] ?? ALL_WORKSPACE_GROUPS);
  return buildProgramHolderWorkspace(ctx, opts.onlineStudy === true, groups);
}

async function buildProgramHolderWorkspace(
  ctx: Awaited<ReturnType<typeof requireProgramHolder>>,
  includeOnlineStudy: boolean,
  groups?: ReadonlySet<ProgramHolderWorkspaceGroup>,
): Promise<ProgramHolderWorkspace> {
  const want = (group: ProgramHolderWorkspaceGroup) => !groups || groups.has(group);
  if (ctx.mode === 'holder') {
    const holderId = ctx.holderId;
    after(async () => {
      await ensureProgramHolderQuickBooksContractor(ctx.db, holderId).catch(() => {
        logger.warn('[program-holder] QuickBooks contractor reconciliation pending');
      });
    });
  }
  if (ctx.mode === 'admin') {
    return {
      mode: 'admin',
      holder: null,
      profile: null,
      programs: [],
      enrollments: [],
      studentLessonDetails: {},
      schoolApplicants: [],
      upcomingEnrollments: [],
      applicants: [],
      convertedStudents: [],
      hours: [],
      documents: [],
      reports: [],
      testingReports: [],
      courseAssignments: [],
      payoutProfile: null,
      payoutSchedules: [],
      notificationPreferences: null,
      acknowledgements: [],
      imageReleaseConsent: null,
      contactAccessGranted: false,
      requiresEnchantedHeartsTerms: false,
      phoneLine: null,
    };
  }

  const { db, holderId, programIds, profile } = ctx;
  const [holderRes, acknowledgementsRes, imageReleaseRes, assignments] = await Promise.all([
    db
      .from('program_holders')
      .select(
        'id,status,mou_signed,mou_holder_signed_at,mou_status,mou_type,approved_at,payout_status,organization_name,name,contact_phone,contact_email,is_using_internal_lms,hvac_license_url,features',
      )
      .eq('id', holderId)
      .maybeSingle(),
    db
      .from('program_holder_acknowledgements')
      .select('document_type,acknowledged_at')
      .eq('user_id', profile.id),
    db
      .from('image_release_consents')
      .select('id,signed_at,granted,revoked_at')
      .eq('user_id', profile.id)
      .eq('granted', true)
      .is('revoked_at', null)
      .maybeSingle(),
    resolveProgramAssignmentsForHolder(db, holderId),
  ]);
  const displayProgramIds = [...new Set([...programIds, ...assignments.map((row) => row.program_id)])];
  const acknowledgements = acknowledgementsRes.data ?? [];
  const holderName = `${holderRes.data?.organization_name || ''} ${holderRes.data?.name || ''}`;
  const requiresEnchantedHeartsTerms = /enchanted hearts/i.test(holderName);
  const signedTypes = new Set(acknowledgements.map((item: any) => item.document_type));
  const referralsReady = want('roster')
    ? await programHolderReferralsReady(db, holderId, holderRes.data ?? null)
    : false;
  const contactProjection = studentContactProjection(
    requiresEnchantedHeartsTerms,
    signedTypes.has('non_compete'),
  );
  const contactAccessGranted = contactProjection.granted;
  const enrollmentContactColumns = contactProjection.enrollment;
  const applicantContactColumns = contactProjection.applicant;
  const applicantNotesColumns = contactProjection.notes;
  const programWideStudentAccess = holderRes.data?.features?.program_wide_student_access === true;
  // Program-wide access used to drop holder scoping entirely (.match({})
  // below), returning EVERY holder's enrollments for the shared programs.
  // It now resolves to an explicit holder set: the holder plus, for
  // regional teams, the holders sharing the same shared_team_key. Wide
  // access without a team key fails closed to the holder's own records.
  let rosterHolderIds = [holderId];
  if (programWideStudentAccess) {
    const teamKey = holderRes.data?.features?.regional_assignment?.shared_team_key;
    if (typeof teamKey === 'string' && teamKey) {
      const { data: teamHolders, error: teamError } = await db
        .from('program_holders')
        .select('id')
        .filter('features->regional_assignment->>shared_team_key', 'eq', teamKey);
      if (teamError) throw new Error('Program Holder team scope could not load.');
      rosterHolderIds = [
        ...new Set([holderId, ...((teamHolders ?? []).map((row: any) => row.id) as string[])]),
      ];
    }
  }
  const regionalAssignment =
    holderRes.data?.features?.regional_assignment &&
    typeof holderRes.data.features.regional_assignment === 'object'
      ? holderRes.data.features.regional_assignment
      : null;
  const isGaryRegionalCoordinator =
    holderRes.data?.features?.approved_role === 'Gary Regional Site Coordinator' &&
    regionalAssignment?.shared_team_key === 'gary-indiana-regional-team' &&
    regionalAssignment?.all_programs_in_region === true;
  const garyHub = { latitude: 41.5863, longitude: -87.351 };
  const garyRadiusMiles = Number(regionalAssignment?.radius_miles || 40);
  const [
    programsRes,
    regionalApplicantsRes,
    enrollmentsRes,
    upcomingRes,
    applicantsRes,
    convertedStudentsRes,
    hoursRes,
    documentsRes,
    reportsRes,
    coursesRes,
    canonicalCourseLinksRes,
    payoutRes,
    schedulesRes,
    notificationRes,
    phoneLineRes,
    extensionRes,
  ] = await Promise.all([
    displayProgramIds.length && want('programs')
      ? db
          .from('programs')
          .select(
            'id,name,title,slug,status,is_active,credential_name,total_hours,tuition,total_cost,price,is_free,funding,funding_tags,funding_eligibility,funding_eligible,wioa_approved,etpl_listed,hero_image_url,image_url,cover_image_url,short_description,description,full_description,what_you_learn,career_outcomes,salary_min,salary_max,estimated_weeks,delivery_method',
          )
          .in('id', displayProgramIds)
          .order('title')
      : Promise.resolve({ data: [] }),
    isGaryRegionalCoordinator && want('roster')
      ? db
          .from('applications')
          .select(
            'id,user_id,full_name,first_name,last_name,email,phone,address,city,state,zip,zip_code,program_id,program_slug,program_interest,status,created_at',
          )
          .is('revoked_at', null)
          .in('status', ['submitted', 'under_review', 'pending', 'applied'])
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    programIds.length && want('roster')
      ? db
          .from('program_enrollments')
          .select(
            `id,user_id,student_id,program_holder_id,full_name,status,enrollment_state,program_id,program_slug,course_id,start_date,created_at,enrolled_at,progress_percent,at_risk,next_required_action,training_start_date,training_end_date,total_hours_completed,lms_completed,practical_skills_verified,expected_end_date,completed_at,completion_date${enrollmentContactColumns}`,
          )
          .in('program_holder_id', rosterHolderIds)
          .in('program_id', programIds)
          .is('revoked_at', null)
          // No status allowlist: admin's roster for this holder carries
          // every enrollment state (suspended, withdrawn, payment
          // required, …), and the Dec 7, 2026 sweep found learners in
          // those states silently missing from the portal because this
          // query filtered them out at SQL level. States are labelled
          // in the UI instead of hidden.
          .order('enrolled_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    programIds.length && want('roster')
      ? db
          .from('program_enrollments')
          .select(
            `id,user_id,student_id,program_holder_id,full_name,status,enrollment_state,program_id,program_slug,training_start_date,training_end_date,student_start_date,expected_end_date,start_date${enrollmentContactColumns}`,
          )
          .in('program_holder_id', rosterHolderIds)
          .in('program_id', programIds)
          .is('revoked_at', null)
          .in('status', ['active', 'enrolled', 'in_progress', 'funded'])
          .order('training_start_date', { ascending: true, nullsFirst: false })
      : Promise.resolve({ data: [] }),
    programIds.length && referralsReady && want('roster')
      ? db
          .from('program_holder_students')
          .select(
            `id,application_id,user_id,student_id,program_holder_id,applicant_name,status,application_status,program_id,created_at,label${applicantNotesColumns},call_date,call_outcome,next_follow_up,work_start_date,work_site${applicantContactColumns}`,
          )
          .eq('program_holder_id', holderId)
          .in('program_id', programIds)
          .in('status', ['applicant', 'applied', 'pending'])
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    programIds.length && want('roster')
      ? db
          .from('program_holder_students')
          .select(
            `id,user_id,student_id,enrollment_id,program_holder_id,applicant_name,status,application_status,program_id,label${applicantNotesColumns},call_date,call_outcome,work_start_date,completion_date,work_progress,hours_taught,hours_required,work_site,updated_at${applicantContactColumns}`,
          )
          .eq('program_holder_id', holderId)
          .in('program_id', programIds)
          .eq('status', 'enrolled')
          .order('updated_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    want('training')
      ? loadTrainingRows((start, end) => db
          .from('hour_entries')
          .select(
            'id,user_id,status,approval_status,hours,hours_claimed,accepted_hours,progress_entry_id,work_date,program_slug,category,notes,created_at',
          )
          .eq('program_holder_id', holderId)
          .order('work_date', { ascending: false })
          .order('id')
          .range(start, end))
      : Promise.resolve({ data: [], error: null }),
    want('documents')
      ? db
          .from('program_holder_documents')
          .select('*')
          .eq('user_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(500)
      : Promise.resolve({ data: [] }),
    want('reports')
      ? db
          .from('program_holder_reports')
          .select('*')
          .eq('program_holder_id', holderId)
          .order('created_at', { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] }),
    want('courses')
      ? db
          .from('program_holder_courses')
          .select(
            'id,program_id,course_id,status,term_name,start_date,end_date,credential_alignment_status,custom_syllabus_path,custom_syllabus_filename,custom_syllabus_uploaded_at',
          )
          .eq('program_holder_id', holderId)
      : Promise.resolve({ data: [] }),
    programIds.length && want('courses')
      ? db.from('program_courses').select('id,program_id,course_id').in('program_id', programIds)
      : Promise.resolve({ data: [] }),
    want('payout')
      ? db
          .from('program_holder_payouts')
          .select(
            'payout_provider,provider_recipient_id,payouts_enabled,transfers_enabled,instant_payouts_enabled,verification_status,quickbooks_sync_status,last_provider_sync_at',
          )
          .eq('user_id', profile.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Student funding and reimbursement records are administrator-only.
    Promise.resolve({ data: [] }),
    want('settings')
      ? db
          .from('notification_preferences')
          .select(
            'email_course_updates,sms_urgent,sms_phone,email_delivery_updates,sms_delivery_updates,paris_orientation_completed_at,email_student_sign_in,sms_student_sign_in',
          )
          .eq('user_id', profile.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    want('settings')
      ? db
          .from('phone_numbers')
          .select('id,e164,label,extension,status')
          .eq('assigned_profile_id', profile.id)
          .neq('status', 'released')
          .order('is_primary', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    want('settings')
      ? db
          .from('communication_extensions')
          .select('extension,workspace:communication_workspaces(phone_system_id)')
          .eq('profile_id', profile.id)
          .eq('enabled', true)
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // Surface database failures instead of showing an apparently empty dashboard.
  for (const [name, result] of Object.entries({
    holder: holderRes,
    acknowledgements: acknowledgementsRes,
    imageRelease: imageReleaseRes,
    programs: programsRes,
    regionalApplicants: regionalApplicantsRes,
    enrollments: enrollmentsRes,
    upcoming: upcomingRes,
    applicants: applicantsRes,
    convertedStudents: convertedStudentsRes,
    hours: hoursRes,
    documents: documentsRes,
    reports: reportsRes,
    courses: coursesRes,
    canonicalCourseLinks: canonicalCourseLinksRes,
    payout: payoutRes,
    schedules: schedulesRes,
    notifications: notificationRes,
    phoneLine: phoneLineRes,
    extension: extensionRes,
  })) {
    const error = (result as { error?: { message: string } }).error;
    if (error) throw new Error(`Program Holder ${name} could not load: ${error.message}`);
  }

  // Dashboard load performance: the roster, credential, teaching and
  // secondary-course queries below depend only on the parallel blocks
  // above (holder, profile, program ids, roster ids), not on each other,
  // so they run in one parallel block instead of a serial chain. The
  // school-applicant and exit-report loads start here too. Every error
  // check stays at its original position below, so failure precedence
  // and messages are unchanged.
  const rosterUserIds: string[] = Array.from(
    new Set(
      [
        ...(enrollmentsRes.data ?? []),
        ...(upcomingRes.data ?? []),
        ...(convertedStudentsRes.data ?? []),
      ]
        .map(learnerProfileId)
        .filter((value: unknown): value is string => typeof value === 'string' && value.length > 0),
    ),
  );
  const schoolApplicantsPromise = want('roster')
    ? settled(
        loadApprovedSchoolApplicants(
          db,
          holderRes.data?.features,
          (programsRes.data || []).filter((program: any) => programIds.includes(program.id)),
          contactAccessGranted,
          true,
        ),
      )
    : Promise.resolve({ ok: true, value: [] } as Settled<any[]>);
  const exitReportsPromise = want('reports')
    ? settled(loadHolderExitReports(db, holderId))
    : Promise.resolve({ ok: true, value: [] } as Settled<any[]>);
  const loadRosterProgress = async () => {
    if (!rosterUserIds.length || !programIds.length) return { data: [], error: null };
    const apprentices = await loadTrainingRows((start, end) => db
      .from('apprentices').select('id,user_id,program_id')
      .in('user_id', rosterUserIds).in('program_id', programIds)
      .order('id').range(start, end));
    if (apprentices.error) return apprentices;
    const apprenticeById = new Map(apprentices.data.map(row => [row.id, row]));
    const progress = await loadTrainingRows((start, end) => db
      .from('progress_entries')
      .select('id,apprentice_id,program_id,hour_entry_id,hours_worked,work_date,clock_in_at,clock_out_at,status')
      .in('apprentice_id', [...new Set([...rosterUserIds, ...apprenticeById.keys()])])
      .in('program_id', programIds)
      .in('status', ['verified', 'pending', 'submitted'])
      .order('work_date', { ascending: false }).order('id').range(start, end));
    if (progress.error) return progress;
    return {
      data: progress.data.flatMap(row => {
        const apprentice = apprenticeById.get(row.apprentice_id);
        if (!apprentice) return [row];
        return apprentice.program_id === row.program_id
          ? [{ ...row, apprentice_id: apprentice.user_id }] : [];
      }),
      error: null,
    };
  };
  const [secondaryCourses, progressEntriesRes, rosterProfilesOutcome, credentialOutcome, assignedTeaching] =
    await Promise.all([
      want('courses')
        ? db.from('courses')
            .select('id,metadata')
            .contains('metadata', { assignment_kind: 'secondary', program_holder_id: holderId })
        : { data: [], error: null },
      want('training') ? loadRosterProgress() : Promise.resolve({ data: [], error: null }),
      want('roster') && rosterUserIds.length
        ? db.from('profiles').select('id,role,email,phone,full_name').in('id', rosterUserIds)
        : { data: [], error: null },
      want('training') && rosterUserIds.length && programIds.length
        ? loadTrainingRows((start, end) => db
            .from('student_credential_uploads')
            .select('user_id,program_id,upload_type,verification_status,verified_by,credential_earned_date,verified_at')
            .in('user_id', rosterUserIds)
            .in('program_id', programIds)
            .order('id').range(start, end))
        : { data: [], error: null },
      want('courses')
        ? db.from('instructor_assignments').select('course_id')
            .eq('instructor_id', profile.id).eq('active', true)
        : { data: [], error: null },
    ]);
  const rosterProfiles = rosterProfilesOutcome.data;
  const rosterProfilesError = rosterProfilesOutcome.error;
  const credentialUploads = credentialOutcome.data;
  const credentialError = credentialOutcome.error;
  if (secondaryCourses.error) throw new Error('Secondary syllabus courses could not load.');
  coursesRes.data = [...(coursesRes.data ?? []), ...(secondaryCourses.data ?? []).map((course: any) => ({
    id: course.id, course_id: course.id, program_id: course.metadata.holder_program_id,
    custom_syllabus_path: course.metadata.syllabus_path, status: 'under_review',
    term_name: 'Secondary assignment',
  }))] as any;
  const emailByUserId = new Map<string, string>(
    (rosterProfiles ?? [])
      .filter((row) => typeof row.email === 'string' && row.email.trim())
      .map((row) => [row.id, String(row.email).trim()]),
  );
  const phoneByUserId = new Map<string, string>(
    (rosterProfiles ?? [])
      .filter((row) => typeof row.phone === 'string' && row.phone.trim())
      .map((row) => [row.id, String(row.phone).trim()]),
  );
  const programSlugById = new Map((programsRes.data ?? []).map((program: any) => [program.id, program.slug]));
  const withProgramSlug = (row: any) => ({
    ...row, program_slug: row.program_slug || programSlugById.get(row.program_id) || null,
  });
  const trainingRecord = (raw: any) => {
    const row = withProgramSlug(raw);
    const learnerId = learnerProfileId(row);
    return holderTrainingRecord({
      ...row,
      ...(contactAccessGranted
        ? {
            email: row.email || (learnerId ? emailByUserId.get(learnerId) : null),
            phone: row.phone || (learnerId ? phoneByUserId.get(learnerId) : null),
          }
        : {}),
      submitted_hours: submittedTrainingHours(row, hoursRes.data, progressEntriesRes.data),
      training_evidence_status: holderTrainingEvidenceStatus(row, documentsRes.data ?? []),
      ...holderCredentialStatus(row, credentialUploads),
    });
  };
  const includeIsolatedQaFixtures = isIsolatedQaProgramHolderRosterContext({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
    testMode: process.env.TEST_MODE,
  });
  const eligibleRosterUserIds = new Set(
    (rosterProfiles ?? [])
      .filter((row: any) => isLearnerRosterProfile(row, { includeIsolatedQaFixtures }))
      .map((row: any) => row.id),
  );
  const nameByUserId = new Map<string, string>(
    (rosterProfiles ?? [])
      .filter((row: any) => typeof row.full_name === 'string' && row.full_name.trim())
      .map((row: any) => [row.id, row.full_name.trim()]),
  );
  const assignmentStatusByProgramId = new Map(
    assignments.map((row) => [row.program_id, row.status ?? null]),
  );
  const programsWithAssignmentState = (programsRes.data ?? []).map((program: any) => ({
    ...program,
    assignment_status: assignmentStatusByProgramId.get(program.id) ?? null,
  }));
  // Roster eligibility is decided by the canonical learner identity
  // (learnerProfileId), never by user_id alone: the old filter passed any
  // row whose user_id was null without checking its profile (test and
  // wrong-role accounts leaked in) and dropped rows whose user_id and
  // student_id disagree (genuinely enrolled students vanished), while the
  // office directory included those same rows — the pickers disagreed by
  // construction.
  const isEligibleRosterRow = (row: any) => {
    const id = learnerProfileId(row);
    return id !== null && eligibleRosterUserIds.has(id);
  };
  const enrolledRoster = (enrollmentsRes.data ?? [])
    .filter(isEligibleRosterRow)
    .map((raw: any) => {
      const row = withProgramSlug(raw);
      const verified = verifiedTrainingForEnrollment(
        row,
        hoursRes.data ?? [],
        progressEntriesRes.data ?? [],
      );
      return {
        ...row,
        full_name: row.full_name?.trim() || nameByUserId.get(learnerProfileId(row) || '') || 'Student',
        total_hours_completed: Math.max(Number(row.total_hours_completed || 0), verified.total),
        training_start_date: row.training_start_date || verified.firstDate || null,
      };
    });
  const onlineStudyPromise = settled(
    (async (): Promise<any[]> =>
      includeOnlineStudy ? await loadHolderOnlineStudy(db, enrolledRoster) : [])(),
  );
  const upcomingRoster = (upcomingRes.data ?? []).filter(isEligibleRosterRow);
  const convertedRoster = (convertedStudentsRes.data ?? []).filter(isEligibleRosterRow);
  // Holder-specific course rows override the canonical program/course catalog.
  const canonicalCourseIds = [
    ...new Set(
      [...(canonicalCourseLinksRes.data ?? []), ...(coursesRes.data ?? [])]
        .map((row: any) => row.course_id)
        .filter(Boolean),
    ),
  ];
  const trainingCoursesRes = canonicalCourseIds.length
    ? await db
        .from('training_courses')
        .select('id,title,status,is_published,is_active,canonical_course_id,review_status')
        .in('id', canonicalCourseIds)
    : { data: [], error: null };
  if (trainingCoursesRes.error) throw new Error('Program Holder delivery catalog could not load.');
  const authoredIds = [
    ...new Set([
      ...canonicalCourseIds,
      ...(trainingCoursesRes.data ?? []).map((row: any) => row.canonical_course_id).filter(Boolean),
    ]),
  ];
  const authoredCoursesRes = authoredIds.length
    ? await db
        .from('courses')
        .select(
          'id,title,status,is_active,generation_status,generation_progress,generation_paused,review_status,updated_at',
        )
        .in('id', authoredIds)
    : { data: [], error: null };
  if (trainingCoursesRes.error || authoredCoursesRes.error)
    throw new Error('Program Holder course catalog could not load.');
  const courseMetadata = new Map(
    [...(authoredCoursesRes.data ?? []), ...(trainingCoursesRes.data ?? [])].map((row: any) => [
      row.id,
      row,
    ]),
  );
  const buildMetadata = new Map((authoredCoursesRes.data ?? []).map((row: any) => [row.id, row]));
  const deliveryMetadata = new Map(
    (trainingCoursesRes.data ?? []).map((row: any) => [row.id, row]),
  );
  const progressFor = (id: string) => {
    const delivery: any = deliveryMetadata.get(id);
    return curriculumProgress(buildMetadata.get(delivery?.canonical_course_id || id), delivery);
  };
  const deliveryAssignments = (coursesRes.data ?? []).map((row: any) => ({
    ...row,
    title: (courseMetadata.get(row.course_id) as any)?.title,
    published: progressFor(row.course_id).published,
    build: progressFor(row.course_id),
  }));
  for (const link of canonicalCourseLinksRes.data ?? []) {
    const course: any = courseMetadata.get(link.course_id);
    if (
      !course ||
      deliveryAssignments.some(
        (row) => row.program_id === link.program_id && row.course_id === link.course_id,
      )
    )
      continue;
    deliveryAssignments.push({
      ...link,
      title: course.title,
      status: course.status,
      source: 'canonical_program',
      published: progressFor(link.course_id).published,
      build: progressFor(link.course_id),
    });
  }
  // Retired catalog records remain stored, but are not current teaching choices.
  const currentAssignments = deliveryAssignments.filter(row => {
    const delivery: any = deliveryMetadata.get(row.course_id);
    const authored: any = buildMetadata.get(delivery?.canonical_course_id || row.course_id);
    return authored?.status !== 'archived' && authored?.is_active !== false;
  });
  const learningMaterials: NonNullable<ProgramHolderWorkspace['learningMaterials']> = { courses: [], workbooks: [] };
  let courseSyllabi: HolderCourseSyllabus[] = [];
  try {
    if (assignedTeaching.error) throw new Error('Teaching material access could not be verified.');
    const publishedAssignments = currentAssignments.filter(row => row.published);
    const teachingProgramIds = [...new Set(publishedAssignments.map(row => row.program_id).filter(Boolean))];
    const teachingBooks = teachingProgramIds.length
      ? await db.from('digital_workbooks').select('id,title,slug,program_id').eq('is_active', true)
          .in('program_id', teachingProgramIds).order('title')
      : { data: [], error: null };
    if (teachingBooks.error) throw new Error('Teaching workbooks could not be loaded.');
    const books = teachingBooks.data ?? [];
    // The workbook itself also requires a current license for this exact
    // assignment. Show the next action rather than advertising a dead link.
    const hvacLicense = publishedAssignments.some(row => row.course_id === HVAC_COURSE_ID) ||
      books.some(row => row.slug === HVAC_WORKBOOK_SLUG)
      ? await getInstructorCurriculumLicenseStatus(db, profile.id, { courseId: HVAC_COURSE_ID })
      : null;
    learningMaterials.workbooks = books.map(row => {
      const material = { id: row.id, title: row.title, href: `/workbooks/${row.slug}` };
      if (row.slug !== HVAC_WORKBOOK_SLUG || hvacLicense?.authorized) return material;
      if (hvacLicense && ['unsigned', 'no_license', 'revoked'].includes(hvacLicense.reason)) {
        return {
          ...material, locked: true,
          accessNotice: 'The workbook unlocks after you sign the approved HVAC curriculum agreement and your instructor license is active. The signing link appears on your dashboard when the agreement is available.',
        };
      }
      return {
        ...material, locked: true,
        accessNotice: 'Workbook access could not be verified for this teaching assignment. Contact Elevate support.',
      };
    });
    // Syllabus per published course, built from the real modules/lessons/
    // objectives learners see. Programs with no published course (e.g. CNA,
    // CDL today) honestly have no syllabus to show yet.
    const visibleAssignments = publishedAssignments.filter(
      (row) => row.course_id !== HVAC_COURSE_ID || hvacLicense?.authorized,
    );
    const teachingCourses = [...new Map<string, any>(visibleAssignments.map(row => [row.course_id, row])).values()];
    learningMaterials.courses = teachingCourses.map(row => ({
      id: row.course_id,
      title: row.title || 'Assigned course',
      href: `/lms/courses/${row.course_id}`,
    }));
    const syllabusCourseIds = teachingCourses.map(row => row.course_id);
    if (syllabusCourseIds.length) {
      const [modulesRes, lessonsRes] = await Promise.all([
        db.from('course_modules').select('id,course_id,title,order_index')
          .in('course_id', syllabusCourseIds).eq('is_published', true).order('order_index'),
        db.from('course_lessons')
          .select('id,course_id,module_id,title,order_index,duration_minutes,learning_objectives')
          .in('course_id', syllabusCourseIds).eq('is_published', true).order('order_index'),
      ]);
      if (modulesRes.error || lessonsRes.error) throw new Error('Course syllabi could not be loaded.');
      const lessonsByModule = new Map<string, any[]>();
      for (const lesson of lessonsRes.data ?? []) {
        const list = lessonsByModule.get(lesson.module_id) ?? [];
        list.push(lesson);
        lessonsByModule.set(lesson.module_id, list);
      }
      courseSyllabi = teachingCourses.map(row => ({
        courseId: row.course_id,
        programId: row.program_id ?? null,
        title: row.title || 'Assigned course',
        href: `/lms/courses/${row.course_id}`,
        modules: (modulesRes.data ?? [])
          .filter(module => module.course_id === row.course_id)
          .map(module => ({
            title: module.title,
            lessons: (lessonsByModule.get(module.id) ?? []).map(lesson => ({
              title: lesson.title,
              durationMinutes: lesson.duration_minutes ?? null,
              objectives: Array.isArray(lesson.learning_objectives)
                ? lesson.learning_objectives.filter((item: unknown) => typeof item === 'string')
                : [],
            })),
          }))
          .filter(module => module.lessons.length > 0),
      })).filter(syllabus => syllabus.modules.length > 0);
    }
  } catch {
    logger.error('PROGRAM_HOLDER_LEARNING_MATERIALS_UNAVAILABLE');
    learningMaterials.error = 'Learning material links could not be loaded. Open My Courses or Workbooks to retry.';
  }
  if (progressEntriesRes.error)
    throw new Error('Program Holder verified training hours could not load.');
  if (rosterProfilesError)
    throw new Error(
      `Program Holder roster profiles could not load: ${rosterProfilesError.message}`,
    );
  if (credentialError) throw new Error('Program Holder certification status could not load.');
  const onlineStudySessions = unwrapSettled(await onlineStudyPromise);

  let phoneLine = phoneLineRes.data ?? null;
  const extension = extensionRes.data?.extension ?? phoneLine?.extension ?? null;
  const workspaceValue = extensionRes.data?.workspace as
    | { phone_system_id?: string | null }
    | { phone_system_id?: string | null }[]
    | null
    | undefined;
  const phoneSystemId = Array.isArray(workspaceValue)
    ? workspaceValue[0]?.phone_system_id
    : workspaceValue?.phone_system_id;
  if (!phoneLine && phoneSystemId) {
    const { data: primaryLine } = await db
      .from('phone_numbers')
      .select('id,e164,label,status')
      .eq('phone_system_id', phoneSystemId)
      .eq('is_primary', true)
      .neq('status', 'released')
      .maybeSingle();
    phoneLine = primaryLine ? { ...primaryLine, extension } : null;
  } else if (phoneLine) {
    phoneLine = { ...phoneLine, extension };
  }

  const holderApplicantRows = (applicantsRes.data ?? []).filter(
    (row: any) => !hasActiveProgramEnrollment(row, enrolledRoster),
  );
  const distanceCheckedRegionalApplicants = isGaryRegionalCoordinator
    ? (
        await Promise.all(
          (regionalApplicantsRes.data ?? []).map(async (row: any) => {
            const address = [row.address, row.city, row.state || 'IN', row.zip_code || row.zip]
              .filter(Boolean)
              .join(', ');
            if (!address) return null;
            const cityCenter = getGaryRegionalCityCenter(row.city);
            const geocodedLocation = cityCenter ? null : await geocodeAddress(address);
            const location =
              cityCenter || (isGeocodingResult(geocodedLocation) ? geocodedLocation : null);
            if (!location) return null;
            const distanceMiles = calculateDistanceMiles(
              garyHub.latitude,
              garyHub.longitude,
              location.latitude,
              location.longitude,
            );
            return distanceMiles <= garyRadiusMiles ? { ...row, distanceMiles } : null;
          }),
        )
      ).filter(Boolean)
    : [];
  const regionalOwnership = distanceCheckedRegionalApplicants.length
    ? await db
        .from('program_holder_students')
        .select('application_id,program_holder_id,program_holders(status,features)')
        .in(
          'application_id',
          distanceCheckedRegionalApplicants.map((row: any) => row.id),
        )
    : { data: [], error: null };
  if (regionalOwnership.error)
    throw new Error('Regional applicant ownership could not be verified.');
  const locallyControlledApplicationIds = new Set(
    (regionalOwnership.data ?? [])
      .filter((row: any) => {
        const holder = Array.isArray(row.program_holders)
          ? row.program_holders[0]
          : row.program_holders;
        return (
          row.program_holder_id !== holderId &&
          ['active', 'approved', 'approved_pending_mou'].includes(holder?.status) &&
          holder?.features?.regional_assignment?.shared_team_key !==
            regionalAssignment?.shared_team_key
        );
      })
      .map((row: any) => row.application_id),
  );
  const regionalApplicantRows = isGaryRegionalCoordinator
    ? distanceCheckedRegionalApplicants
        .filter((row: any) => !locallyControlledApplicationIds.has(row.id))
        .map((row: any) => ({
          ...holderApplicantRows.find((assigned: any) => assigned.application_id === row.id),
          id:
            holderApplicantRows.find((assigned: any) => assigned.application_id === row.id)?.id ||
            row.id,
          regional_application_id: row.id,
          application_id: row.id,
          user_id: row.user_id,
          enrollment_id: null,
          applicant_name:
            row.full_name ||
            [row.first_name, row.last_name].filter(Boolean).join(' ') ||
            'Applicant',
          applicant_email: contactAccessGranted ? row.email : undefined,
          applicant_phone: contactAccessGranted ? row.phone : undefined,
          status: 'applied',
          application_status: row.status,
          program_id: row.program_id,
          program_slug: row.program_slug || row.program_interest,
          created_at: row.created_at,
          label: `Gary regional applicant · ${row.distanceMiles.toFixed(1)} mi`,
          call_notes:
            holderApplicantRows.find((assigned: any) => assigned.application_id === row.id)
              ?.call_notes || null,
          call_date:
            holderApplicantRows.find((assigned: any) => assigned.application_id === row.id)
              ?.call_date || null,
          call_outcome:
            holderApplicantRows.find((assigned: any) => assigned.application_id === row.id)
              ?.call_outcome || null,
          next_follow_up:
            holderApplicantRows.find((assigned: any) => assigned.application_id === row.id)
              ?.next_follow_up || null,
          work_start_date: null,
          work_site: row.city,
        }))
    : [];
  const applicantRows = isGaryRegionalCoordinator
    ? [
        ...regionalApplicantRows,
        ...holderApplicantRows.filter(
          (assigned: any) =>
            !regionalApplicantRows.some(
              (row: any) =>
                row.id === assigned.id || row.application_id === assigned.application_id,
            ),
        ),
      ]
    : holderApplicantRows;
  // Deduplicate assigned applicants for EVERY holder, by canonical
  // identity (user id, normalized email, normalized name+phone — the same
  // keys admin assignment uses). The old code deduplicated only for
  // all-applicant-access and Gary holders and keyed on application_id
  // alone, so the same person assigned under two applications — or with
  // a case-variant name — appeared twice in every holder's lists.
  const deduplicatedApplicants = dedupeApplicantRows(applicantRows);

  const canonicalEnrollmentIds = new Set(enrolledRoster.map((row: any) => row.id).filter(Boolean));
  const canonicalEnrollmentKeys = new Set(enrolledRoster.map(learnerProgramKey).filter(Boolean));
  const deduplicatedConvertedStudents = convertedRoster.filter((row: any) => {
    const key = learnerProgramKey(row);
    return (
      !(row.enrollment_id && canonicalEnrollmentIds.has(row.enrollment_id)) &&
      !(key && canonicalEnrollmentKeys.has(key))
    );
  });

  const schoolApplicants = unwrapSettled(await schoolApplicantsPromise);

  const exitReports = unwrapSettled(await exitReportsPromise);

  // Lesson drill-down + weekly pace (Phases 2–3), loaded with the roster
  // group only. Failure-isolated like the syllabus block above: a missing
  // pace-target table (migration pending) or a progress read error must
  // not take the whole roster down — the Students section simply renders
  // without the drill-down.
  let studentLessonDetails: Record<string, HolderStudentLessonDetail> = {};
  if (want('roster') && enrolledRoster.length) {
    try {
      studentLessonDetails = await loadHolderStudentLessonDetails(
        db,
        enrolledRoster,
        programIds,
        rosterHolderIds,
      );
    } catch {
      logger.error('PROGRAM_HOLDER_LESSON_DETAILS_UNAVAILABLE');
    }
  }

  return {
    mode: 'holder',
    schoolApplicants,
    studentLessonDetails,
    holder: holderRes.data ?? null,
    profile,
    programs: programsWithAssignmentState,
    enrollments: enrolledRoster.map(trainingRecord),
    upcomingEnrollments: upcomingRoster.map(trainingRecord),
    // Assigned applicants are returned on the strength of the assignment
    // rows themselves. They used to be discarded unless the holder's
    // features carried recruiting_enabled — a flag only one assignment
    // path sets — so holders whose applicants arrived by auto-routing
    // saw an empty Assigned Applications page despite admin having
    // assigned them. recruiting_enabled now gates only the outreach /
    // call-queue tools in the view, not the list of assigned people.
    applicants: deduplicatedApplicants,
    convertedStudents: deduplicatedConvertedStudents.map((row: any) =>
      trainingRecord({
        ...row,
        roster_source: 'holder_student',
        full_name: row.applicant_name || 'Student',
        enrollment_state: row.status,
        training_start_date: row.work_start_date,
        training_end_date: null,
        total_hours_completed: Number(row.hours_taught || 0),
        progress_percent:
          Number(row.hours_required || 0) > 0
            ? Math.min(
                100,
                Math.round((Number(row.hours_taught || 0) / Number(row.hours_required)) * 100),
              )
            : 0,
        next_required_action:
          row.work_progress && row.work_progress !== 'Not started'
            ? row.work_progress
            : 'Record training progress',
      }),
    ),
    hours: hoursRes.data ?? [],
    onlineStudySessions,
    documents: documentsRes.data ?? [],
    reports: reportsRes.data ?? [],
    testingReports: exitReports,
    courseAssignments: currentAssignments,
    learningMaterials,
    courseSyllabi,
    payoutProfile: payoutRes.data ?? null,
    payoutSchedules: schedulesRes.data ?? [],
    notificationPreferences: notificationRes.data ?? null,
    acknowledgements,
    imageReleaseConsent: imageReleaseRes.data ?? null,
    contactAccessGranted,
    requiresEnchantedHeartsTerms,
    phoneLine,
  };
}

export function programTitle(programs: any[], programId?: string | null, slug?: string | null) {
  const program = programs.find((item) => item.id === programId || (slug && item.slug === slug));
  return program?.title || program?.name || slug || 'Assigned program';
}

