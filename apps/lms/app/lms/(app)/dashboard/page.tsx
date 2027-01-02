import { isBlockedExternalTraining } from '@/lib/curriculum/external-training-policy.mjs';
import { selectProgramCardEnrollments } from '@/lib/learner/onboarding-enrollment';
import { resolveAssignedLearnerHome } from '@/lib/portal/assigned-learner-home';
import { loadCourseActivity } from '@/lib/learner/course-activity';
import { CareerPlan } from '@/components/career/CareerPlan';
import { loadCareerPlan } from '@/lib/career/plan';
import ProgramGuideResources from '@/components/resources/ProgramGuideResources';
import CourseSyllabus, { type CourseSyllabusRecord } from '@/components/learner/CourseSyllabus';
import { StudentCompletionTasks } from '@/components/learner/StudentCompletionTasks';
import { GrantFundedChecklist } from '@/components/learner/GrantFundedChecklist';
import { DashboardOrientationPanel } from '@/components/learner/DashboardOrientation';
import { ParisCareerGuide } from '@/components/career/ParisCareerGuide';
import HvacHandsOnClock from '@/components/learner/HvacHandsOnClock';
import HvacStartHere from '@/components/learner/HvacStartHere';
import BookkeepingStudyGuide from '@/components/learner/BookkeepingStudyGuide';
import LessonWorkSavingGuide from '@/components/learner/LessonWorkSavingGuide';
import { loadQwikStudyCode } from '@/lib/learner/qwik-study-access';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isApprenticeWorkspaceRole } from '@/lib/navigation/navigation-config';
import { PortalRouter } from '@/lib/routing/portal-router';
import {
  ArrowRight,
  Award,
  BadgeCheck,
  BarChart2,
  BookOpen,
  CalendarDays,
  CheckCircle,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  GraduationCap,
  Mail,
  MessageSquare,
  Play,
  Trophy,
  Upload,
  Users,
  Video,
} from 'lucide-react';
import { generateInternalMetadata } from '@/lib/seo/metadata';
import { createClient } from '@/lib/supabase/server';
import { requireRole } from '@/lib/auth/require-role';
import { logger } from '@/lib/logger';
import { NotificationBell } from '@/components/lms/NotificationBell';
import { GlobalSearch } from '@/components/lms/GlobalSearch';
import { getProgramCardImage } from '@/lib/images/programImages';
import { loadLearnerWorkspace } from '@/lib/learner/workspace';
import { selectHeroEnrollment } from '@/lib/learner/hero-course';
import { getLearnerCareerMatches } from '@/lib/learner/career-matches';
import JobCard from '@/components/jobs/JobCard';
import { MARKETING_HOST } from '@/lib/routing/portal-map';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { learnerCanSeeBilling } from '@/lib/billing/learner-payment-plan-visibility';
import { loadLearnerBillingRequirement } from '@/lib/billing/learner-billing-requirement';
import { getStudentBillingStatus } from '@/lib/billing/student-balance';
import { StudentBillingStatusCard } from '@/components/billing/StudentBalanceBreakdown';
import { MandatoryBillingSetup } from '@/components/learner/MandatoryBillingSetup';
import { loadEarnedCredentials, loadRecentQuizAttempts } from '@/lib/learner/dashboard-evidence';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = generateInternalMetadata({
  title: 'Student Dashboard',
  description: 'Your learning dashboard — track progress, courses, and achievements',
  path: '/lms/dashboard',
});

export const dynamic = 'force-dynamic';

type CourseEnrollmentRow = {
  id: string;
  status: string | null;
  course_id: string | null;
  created_at: string | null;
  completed_at: string | null;
};

type CourseRow = {
  id: string;
  title: string | null;
  description: string | null;
  status: string | null;
  is_active: boolean | null;
};

type LessonRow = {
  id: string;
  title: string | null;
  duration_minutes: number | null;
};

function paidStatus(status: string | null | undefined) {
  const value = String(status ?? '').toLowerCase();
  return value === 'completed' || value === 'succeeded' || value === 'paid';
}

export default async function StudentDashboard() {
  const actorDb = await createClient();
  const verifiedSession = await getVerifiedUser(actorDb);
  const user = verifiedSession.user;
  const db = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(db, user?.id);
  const profile = subject.previewing ? null : (await requireRole([
    'student',
    'learner',
    'apprentice',
    'barber_apprentice',
    'cosmetology_apprentice',
    'admin',
    'super_admin',
  ])).profile;
  const supabase = subject.previewing ? db : actorDb;
  const isAdminActor = ['admin', 'super_admin'].includes(String(profile?.role || ''));
  if (isAdminActor && !subject.previewing) return <NeutralStudentPortalPreview />;

  const subjectId = subject.userId;
  const { data: storedSubjectProfile } = subject.previewing
    ? await db.from('profiles').select('role,full_name,email').eq('id', subjectId).maybeSingle()
    : { data: profile };
  // requireRole above has already verified a learner membership. Keep staff
  // employment separate from the learner's coursework and requirements.
  const subjectProfile =
    storedSubjectProfile?.role === 'staff'
      ? { ...storedSubjectProfile, role: 'student' }
      : storedSubjectProfile;
  // Old bookmarks and installed Student app shortcuts must not create a second
  // home for apprentices. Shared course routes remain available with apprentice chrome.
  const assignedHome = await resolveAssignedLearnerHome(db, subjectId);
  if (assignedHome?.startsWith('/apprentice')) redirect(assignedHome);
  if (!assignedHome && isApprenticeWorkspaceRole(subjectProfile?.role))
    redirect(PortalRouter.get('apprentice'));
  const workspace = await loadLearnerWorkspace(subjectId, subjectProfile?.role || 'student');
  const hasHvacEnrollment = workspace.enrollments.some(
    (row) =>
      ['hvac-technician', 'hvac', 'hvac-epa-608'].includes(row.program_slug || '') &&
      ['active', 'enrolled', 'in_progress', 'confirmed'].includes(row.status),
  );
  const qwikStudyCode = hasHvacEnrollment ? await loadQwikStudyCode(db, subjectId) : null;
  const showBilling = await learnerCanSeeBilling(db, subjectId, subjectProfile?.role);
  const billingRequirement = showBilling
    ? await loadLearnerBillingRequirement(db, subjectId)
    : null;
  // The billing state itself — paid so far, past due, late fees, and the
  // rest of the plan — belongs on the dashboard home, not only on the
  // billing pages (owner order, Jan 2, 2027). A display failure must
  // never break the dashboard.
  const billingStatus = showBilling
    ? await getStudentBillingStatus(db, subjectId).catch(() => null)
    : null;
  const [careerMatches, careerPlan] = await Promise.all([
    getLearnerCareerMatches(subjectId, 4).catch((error) => {
      logger.error(
        'STUDENT_CAREER_MATCHES_FAILED',
        error instanceof Error ? error : new Error(String(error)),
      );
      return null;
    }),
    loadCareerPlan(supabase, subjectId),
  ]);
  const { data: holderStudentRows } = await db
    .from('program_holder_students')
    .select('id,program_holder_id,status')
    .eq('user_id', subjectId);
  const bookkeeping = workspace.enrollments.some((row) =>
    ['bookkeeping', 'finance-bookkeeping-accounting'].includes(
      String(row.program_slug || '').toLowerCase(),
    ),
  );
  const wilkesHolderId = '34876b7d-bce0-44fb-9550-5dc5fff00791';
  const linkedToWilkes = (holderStudentRows ?? []).some(
    (row) =>
      row.program_holder_id === wilkesHolderId &&
      ['applied', 'pending', 'active', 'enrolled', 'completed'].includes(String(row.status)),
  );
  const { data: instructorMailbox } =
    bookkeeping && linkedToWilkes
      ? await db
          .from('communication_email_mailboxes')
          .select('address')
          .eq('program_holder_id', wilkesHolderId)
          .eq('active', true)
          .eq('mailbox_kind', 'program_holder')
          .limit(1)
          .maybeSingle()
      : { data: null };
  const [{ data: courseAccessNotice }, { data: syllabusHolder }] = await Promise.all([
    supabase
      .from('notifications')
      .select('title,message,created_at')
      .eq('user_id', subjectId)
      .eq('metadata->>kind', 'course_access_notice')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    bookkeeping && linkedToWilkes
      ? db.from('program_holders').select('features').eq('id', wilkesHolderId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const courseSyllabus = syllabusHolder?.features?.course_syllabus as
    | CourseSyllabusRecord
    | undefined;
  const holderStudentIds = (holderStudentRows ?? []).map((row) => row.id);
  const { data: meetingRows } = holderStudentIds.length
    ? await db
        .from('program_holder_meetings')
        .select('id,title,starts_at,duration_minutes,communication_room_id,status')
        .in('program_holder_student_id', holderStudentIds)
        .eq('meeting_method', 'video')
        .in('status', ['scheduled'])
        .gte('starts_at', new Date(Date.now() - 15 * 60 * 1000).toISOString())
        .order('starts_at', { ascending: true })
        .limit(3)
    : { data: [] };
  const videoMeetings = (meetingRows ?? []).filter((meeting) => meeting.communication_room_id);

  const [
    certificationsRes,
    earnedCredentialsRes,
    reportedCredentialsRes,
    quizAttemptsRes,
    paymentLogsRes,
    externalCoursesRes,
    externalCompletionsRes,
    personalCourseAccessRes,
  ] = await Promise.all([
    supabase
      .from('certificates')
      .select('id, course_title, issued_at, verification_code')
      .eq('user_id', subjectId)
      .order('issued_at', { ascending: false }),
    loadEarnedCredentials(supabase, subjectId),
    supabase
      .from('credential_verification')
      .select('id, credential_name, issue_date, verification_status')
      .eq('student_id', subjectId)
      .order('issue_date', { ascending: false }),
    loadRecentQuizAttempts(supabase, subjectId),
    showBilling
      ? supabase
          .from('payment_logs')
          .select('id, amount, status, completed_at, created_at')
          .eq('user_id', subjectId)
          .order('created_at', { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [] }),
    supabase
      .from('program_external_courses')
      .select(
        'id, title, partner_name, external_url, description, duration_display, credential_type, credential_name, enrollment_instructions, is_required, elevate_fee_cents, fee_label, support_included, program_id, programs(slug, title)',
      )
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .limit(30),
    supabase
      .from('external_course_completions')
      .select(
        'id, external_course_id, completed_at, certificate_url, approved_at, elevate_sponsored',
      )
      .eq('user_id', subjectId),
    supabase
      .from('external_course_access')
      .select('id, provider, provider_course_id, activation_url, access_status, issued_at, notes')
      .eq('student_id', subjectId)
      .eq('access_status', 'active')
      .order('issued_at', { ascending: true }),
  ]);

  const programEnrollments = selectProgramCardEnrollments(workspace.enrollments
    .filter((row) => row.program_id || row.program_slug)
    .map((row) => ({
      id: row.enrollment_id,
      status: row.status,
      enrolled_at: row.created_at,
      program_id: row.program_id,
      program_slug: row.program_slug,
      programs: { id: row.program_id, title: row.program_title, slug: row.program_slug },
    })));
  const courseEnrollments = workspace.enrollments
    .filter((row) => row.course_id)
    .map((row) => ({
      id: row.enrollment_id,
      status: row.status,
      course_id: row.course_id,
      created_at: row.created_at,
      completed_at: null,
    })) as CourseEnrollmentRow[];
  const certifications = [
    ...(certificationsRes.data ?? []),
    ...(earnedCredentialsRes.data ?? []).map((row: any) => ({
      id: row.id,
      course_title:
        (Array.isArray(row.credentials) ? row.credentials[0] : row.credentials)?.name ??
        'Credential',
      issued_at: row.issued_at,
      verification_code: row.verification_code,
    })),
    ...(reportedCredentialsRes.data ?? []).map((row: any) => ({
      id: row.id,
      course_title: row.credential_name ?? 'Reported credential',
      issued_at: row.issue_date,
      verification_code: null,
      verification_status: row.verification_status,
    })),
  ];
  const personalCourseAccess = (personalCourseAccessRes.data ?? []).filter(course => !isBlockedExternalTraining(course));
  const recentQuizAttempts = quizAttemptsRes.data ?? [];
  const recentPayments = paymentLogsRes.data ?? [];
  const courseIds = Array.from(
    new Set(
      courseEnrollments
        .map((row) => row.course_id)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const { data: courseRows, error: courseRowsError } = courseIds.length
    ? await supabase
        .from('courses')
        .select('id, title, description, status, is_active')
        .in('id', courseIds)
    : { data: [], error: null };
  if (courseRowsError) {
    // A transient catalog read must not strand the whole dashboard. Render the
    // workspace without course titles rather than throwing the page away.
    logger.error('STUDENT_COURSES_FAILED', courseRowsError);
  }

  const courseMap = new Map(
    ((courseRows ?? []) as CourseRow[]).map((course) => [course.id, course]),
  );

  // The hero course comes from the learner's own active enrollment via the
  // shared deterministic selector — never from whichever enrollment row the
  // workspace list happened to surface first, which let a program sibling
  // course the learner is not enrolled in take over the hero and the
  // Continue Learning link (Dec 7, 2026 defect; lib/learner/hero-course.ts).
  const activeWorkspaceEnrollment = selectHeroEnrollment(workspace.enrollments);
  const activeCourseId = activeWorkspaceEnrollment?.course_id ?? null;
  const isPartnerCourse = activeWorkspaceEnrollment?.source_table === 'partner_lms_enrollments';
  const activeCourse = activeCourseId
    ? (courseMap.get(activeCourseId) ??
      (isPartnerCourse
        ? {
            id: activeCourseId,
            title: activeWorkspaceEnrollment?.course_title,
            description: activeWorkspaceEnrollment?.course_description,
            status: 'published',
            is_active: true,
          }
        : null))
    : null;
  const activeCourseIsAvailable =
    isPartnerCourse || (activeCourse?.status === 'published' && activeCourse.is_active === true);

  const readyForLearning = activeCourseIsAvailable && workspace.onboardingSteps.some(
    (step) => step.id === 'orientation' && step.status === 'complete',
  );

  // PARIS guide state (student first-run walk, Dec 31 2026): the guide leads
  // from the student's real account state. Until orientation is complete the
  // dashboard guide opens on the orientation step — the guide's own step 1,
  // whose instruction is "Start with orientation" — instead of presenting the
  // dashboard itself as the current step, and the onboarding steps the
  // workspace has already verified complete are passed as done so the guide
  // advances with the student (the orientation and credential-upload pages
  // already wire `done` this way; the dashboard never did).
  const orientationStepComplete = workspace.onboardingSteps.some(
    (step) => step.id === 'orientation' && step.status === 'complete',
  );
  const parisGuideDone: Array<'orientation' | 'documents'> = [
    ...(orientationStepComplete ? ['orientation' as const] : []),
    ...(workspace.onboardingSteps.some(
      (step) => step.id === 'documents' && step.status === 'complete',
    )
      ? ['documents' as const]
      : []),
  ];

  let lessons: LessonRow[] = [];
  let completedLessonIds = new Set<string>();

  if (activeCourseId && activeCourseIsAvailable && !isPartnerCourse) {
    const [lessonsRes, progressRes] = await Promise.all([
      supabase
        .from('course_lessons')
        .select('id, title, duration_minutes')
        .eq('course_id', activeCourseId)
        .eq('is_published', true)
        .order('order_index', { ascending: true }),
      supabase
        .from('lesson_progress')
        .select('lesson_id, completed')
        .eq('user_id', subjectId)
        .eq('course_id', activeCourseId),
    ]);

    if (lessonsRes.error) logger.error('STUDENT_LESSONS_FAILED', lessonsRes.error);
    if (progressRes.error) logger.error('STUDENT_LESSON_PROGRESS_FAILED', progressRes.error);

    // Keep only usable lesson data; a failed read degrades progress to empty
    // instead of replacing the learner's dashboard with an error page.
    lessons = (lessonsRes.error ? [] : (lessonsRes.data ?? [])) as LessonRow[];
    completedLessonIds = new Set(
      (progressRes.data ?? [])
        .filter(
          (row: any) =>
            row.completed === true &&
            row.lesson_id &&
            lessons.some((lesson) => lesson.id === row.lesson_id),
        )
        .map((row: any) => String(row.lesson_id)),
    );
  }

  const totalLessons = lessons.length;
  let savedActivity: { assessmentsPassed: number; videosCompleted: number } | null = null;
  if (activeCourseId && lessons.length && !isPartnerCourse) {
    try {
      savedActivity = await loadCourseActivity(
        supabase,
        subjectId,
        activeCourseId,
        lessons.map((lesson) => lesson.id),
      );
    } catch (error) {
      logger.error(
        'STUDENT_SAVED_ACTIVITY_FAILED',
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
  const completedLessons = completedLessonIds.size;
  const courseProgress =
    totalLessons > 0 ? Math.min(100, Math.round((completedLessons / totalLessons) * 100)) : 0;
  const nextLesson = lessons.find((lesson) => !completedLessonIds.has(lesson.id)) ?? null;
  const isComplete = totalLessons > 0 && completedLessons >= totalLessons;
  const isFirstVisit = completedLessons === 0;
  const lessonsLeft = Math.max(0, totalLessons - completedLessons);
  const phaseNumber =
    totalLessons > 0 ? Math.min(5, Math.max(1, Math.ceil((courseProgress || 1) / 20))) : 1;

  const resumeHref =
    isPartnerCourse && activeWorkspaceEnrollment?.continue_url
      ? activeWorkspaceEnrollment.continue_url
      : activeCourseId && activeCourseIsAvailable
        ? nextLesson
          ? `/lms/courses/${activeCourseId}/lessons/${nextLesson.id}`
          : `/lms/courses/${activeCourseId}`
        : null;

  const enrolledProgramIds = new Set(
    programEnrollments.map((row: any) => row.program_id).filter(Boolean),
  );
  const externalCourses = (externalCoursesRes.data ?? []).filter(
    (course: any) =>
      enrolledProgramIds.has(course.program_id) && !isBlockedExternalTraining(course),
  );
  const completionByExternalCourseId = new Map(
    (externalCompletionsRes.data ?? []).map((row: any) => [row.external_course_id, row]),
  );

  const paidTotalCents = recentPayments
    .filter((payment: any) => paidStatus(payment.status))
    .reduce((sum: number, payment: any) => sum + Number(payment.amount ?? 0), 0);

  const firstName =
    subjectProfile?.full_name?.split(' ')[0] ||
    subjectProfile?.email?.split('@')[0] ||
    (!subject.previewing ? user?.email?.split('@')[0] : '') ||
    'there';
  const studentHeroImage = activeWorkspaceEnrollment?.program_slug
    ? getProgramCardImage(activeWorkspaceEnrollment.program_slug)
    : programEnrollments[0]?.programs?.slug
      ? getProgramCardImage(programEnrollments[0].programs.slug)
      : '/images/pages/for-students-hero.webp';

  const learningTools = [
    {
      href: '/lms/courses',
      label: 'My Courses',
      text: 'Open your assigned courses and curriculum.',
      image: '/images/pages/training-classroom.webp',
    },
    {
      href: '/syllabi',
      label: 'Course Syllabi',
      text: 'View and download syllabi generated from the live course structure.',
      image: '/images/pages/course-syllabi-2026.webp',
    },
    {
      href: '/lms/assignments',
      label: 'Assignments',
      text: 'Review work, activities, and required submissions.',
      image: '/images/pages/office-admin-desk.jpg',
    },
    {
      href: '/lms/certificates',
      label: 'Certificates',
      text: 'View earned and verified training credentials.',
      image: '/images/pages/admin-courses-partners-hero.webp',
    },
    {
      href: '/lms/certification/upload',
      label: 'Upload Credentials',
      text: 'Submit earned certifications and licenses for staff verification.',
      image: '/images/pages/comp-home-highlight-success.webp',
    },
    {
      href: '/lms/resume-builder',
      label: 'Resume Builder',
      text: 'Create, update, and save your professional resume.',
      image: '/images/pages/career-services-page-5.webp',
    },
    {
      href: '/lms/calendar',
      label: 'Schedule',
      text: 'Review classes, deadlines, and upcoming activity.',
      image: '/images/pages/resume-building-hero.webp',
    },
    {
      href: '/communications/email',
      label: 'Messages',
      text: 'Read your inbox and reply to your instructor or Elevate staff.',
      image: '/images/pages/admin-live-chat-detail.webp',
    },
    {
      href: '/lms/messages',
      label: 'Community Messages',
      text: 'Open private conversations with your Elevate community.',
      image: '/images/pages/contact-hero.jpg',
    },
    {
      href: '/lms/support',
      label: 'Get Help',
      text: 'Reach learner support when you need assistance.',
      image: '/images/pages/about-hero.webp',
    },
  ];

  return (
    <div className="min-h-screen bg-white">
      <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex w-full min-w-0 max-w-none items-center justify-between gap-2 sm:gap-4">
          <div className="flex shrink-0 items-center gap-2 text-sm">
            <GraduationCap className="h-4 w-4 text-brand-blue-700" aria-hidden="true" />
            <span className="font-bold text-slate-950">My Dashboard</span>
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:gap-3">
            <div className="min-w-0 max-w-sm flex-1">
              <GlobalSearch />
            </div>
            <div className="shrink-0">
              <NotificationBell />
            </div>
          </div>
        </div>
      </div>

      <div className="w-full max-w-none space-y-6 px-4 py-6 sm:px-6">
        {!subject.previewing && <GrantFundedChecklist orientationHref="/lms/orientation" />}
        {activeWorkspaceEnrollment ? (
          <section className="overflow-hidden rounded-3xl bg-slate-950 text-white shadow-xl">
            <div className="relative aspect-video">
              <Image
                src={studentHeroImage}
                alt={
                  bookkeeping
                    ? 'Bookkeeping and accounting training'
                    : 'Students building career skills in class'
                }
                fill
                priority
                sizes="100vw"
                className="object-cover object-top"
              />
            </div>
            <div className="p-6 sm:p-8">
              <p className="text-xs font-black uppercase tracking-[0.15em] text-blue-300">
                {activeCourse?.title ??
                  activeWorkspaceEnrollment.program_title ??
                  (bookkeeping ? 'Bookkeeping & Accounting' : 'Your training')}
              </p>
              <h1 className="mt-3 text-3xl font-black text-white sm:text-4xl">
                {!activeCourseIsAvailable
                  ? `Welcome to your program, ${firstName}`
                  : isComplete
                    ? `Training complete, ${firstName}`
                    : isFirstVisit
                      ? `Ready to start, ${firstName}?`
                      : `Keep going, ${firstName}`}
              </h1>
              <p className="mt-3 max-w-2xl text-sm font-medium leading-6 text-slate-100">
                {!activeCourseIsAvailable
                  ? 'Your active program enrollment is confirmed. Open the class guide below and use the sidebar for your courses, documents, and program contact.'
                  : isComplete
                    ? 'Every lesson in this course is recorded complete.'
                    : nextLesson
                      ? `${lessonsLeft} lesson${lessonsLeft === 1 ? '' : 's'} remaining. Next: ${nextLesson.title ?? 'lesson'}.`
                      : 'Your course is active and ready.'}
              </p>
              {totalLessons > 0 && (
                <div className="mt-6 max-w-3xl">
                  <div className="mb-2 flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-100">
                      {completedLessons} of {totalLessons} verified lessons complete
                    </span>
                    <span>{courseProgress}%</span>
                  </div>
                  <p className="mb-3 text-sm leading-6 text-slate-100">
                    {savedActivity
                      ? `${savedActivity.assessmentsPassed} lesson assessments passed · ${savedActivity.videosCompleted} lesson videos completed. `
                      : 'Saved assessment and video activity could not be loaded. '}
                    Passing results stay saved while required workbook reviews and other lesson
                    activities are finished. These counts do not award hands-on hours.
                  </p>
                  <div
                    className="h-3 overflow-hidden rounded-full bg-slate-700"
                    role="progressbar"
                    aria-valuenow={courseProgress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded-full bg-blue-500"
                      style={{ width: `${courseProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {activeCourseIsAvailable && (
                <p className="mt-3 text-sm leading-6 text-slate-100">
                  Choose lessons and follow instructions on the left. Watch the lesson or practice
                  preview on the right. On a phone, switch between Instructions and Preview.
                </p>
              )}
              <div className="mt-7 flex flex-wrap gap-3">
                {activeCourseIsAvailable && resumeHref ? (
                  <Link
                    href={resumeHref}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-blue-600 px-5 py-3 text-sm font-black text-white hover:bg-brand-blue-500"
                  >
                    <Play className="h-4 w-4" />{' '}
                    {isComplete ? 'Review Course' : isFirstVisit ? 'Start Lesson' : 'Continue Learning'}
                  </Link>
                ) : (
                  <Link
                    href="#orientation"
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-blue-600 px-5 py-3 text-sm font-black text-white hover:bg-brand-blue-500"
                  >
                    Start class guide
                  </Link>
                )}
              </div>
            </div>
          </section>
        ) : (
          <section className="overflow-hidden rounded-3xl bg-slate-950 text-white shadow-xl">
            <div className="relative aspect-video">
              <Image
                src="/images/pages/for-students-hero.webp"
                alt="Elevate students learning together"
                fill
                priority
                sizes="100vw"
                className="object-cover object-top"
              />
            </div>
            <div className="p-6 sm:p-8">
              <p className="text-xs font-black uppercase tracking-[0.15em] text-blue-200">
                Welcome, {firstName}
              </p>
              <h1 className="mt-2 max-w-2xl text-3xl font-black text-white sm:text-4xl">
                Choose your next training step
              </h1>
              <p className="mt-3 max-w-2xl font-medium leading-7 text-slate-100">
                You do not currently have an active course enrollment. Review your programs
                and application status before starting training.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href="/lms/courses"
                  className="rounded-xl bg-brand-blue-700 px-5 py-3 font-black text-white hover:bg-brand-blue-800"
                >
                  Browse Courses
                </Link>
                <Link
                  href="/lms/apply/status"
                  className="rounded-xl border border-white/60 bg-white/10 px-5 py-3 font-bold text-white backdrop-blur hover:bg-white/20"
                >
                  Application Status
                </Link>
              </div>
            </div>
          </section>
        )}

        {hasHvacEnrollment ? <HvacStartHere studyCode={qwikStudyCode} /> : null}
        {bookkeeping ? <BookkeepingStudyGuide /> : null}
        {hasHvacEnrollment ? (
          <details className="rounded-2xl border border-slate-200 bg-white p-4">
            <summary className="min-h-11 cursor-pointer font-bold text-slate-950">
              More lesson and workbook help
            </summary>
            <LessonWorkSavingGuide />
          </details>
        ) : <LessonWorkSavingGuide />}
        <section
          className="rounded-2xl border border-slate-200 bg-white p-5"
          aria-label="Documents and agreements"
        >
          <h2 className="text-xl font-black">Your documents & agreements</h2>
          <p className="mt-2 text-sm text-slate-700">
            Read your handbook, MOU, and enrollment documents anytime, including after signing.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/lms/documents"
              className="rounded-xl bg-slate-950 px-4 py-3 font-bold text-white"
            >
              Documents & uploads
            </Link>
            <Link href="/lms/handbook" className="rounded-xl border px-4 py-3 font-bold">
              Student handbook
            </Link>
            <Link href="/lms/legal/student-mou" className="rounded-xl border px-4 py-3 font-bold">
              Participation MOU
            </Link>
            <Link href="/lms/agreements" className="rounded-xl border px-4 py-3 font-bold">
              All agreements & signatures
            </Link>
          </div>
        </section>

        {courseAccessNotice ? (
          <section role="status" className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
            <h2 className="text-xl font-black text-blue-950">{courseAccessNotice.title}</h2>
            <p className="mt-3 text-sm leading-7 text-blue-950">{courseAccessNotice.message}</p>
            <div className="mt-4 flex flex-wrap gap-4">
              <Link href="/lms/documents" className="font-bold underline">
                Review documents & agreements
              </Link>
              <Link href="/communications/email" className="font-bold underline">
                Contact your instructor
              </Link>
            </div>
          </section>
        ) : null}
        <CourseSyllabus
          syllabus={
            workspace.enrollments.some((row) => row.program_id === courseSyllabus?.program_id)
              ? courseSyllabus
              : null
          }
        />
        <ProgramGuideResources />
        <ParisCareerGuide
          current={orientationStepComplete ? 'dashboard' : 'orientation'}
          done={parisGuideDone}
        />
        <DashboardOrientationPanel
          hvac={workspace.enrollments.some(
            (row) =>
              row.program_slug === 'hvac-technician' &&
              [
                'active',
                'enrolled',
                'in_progress',
                'onboarding',
                'orientation',
                'pending',
              ].includes(String(row.status)),
          )}
          bookkeeping={bookkeeping}
          instructorEmail={instructorMailbox?.address}
        />
        {subject.previewing ? (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <span className="font-semibold">
              Admin preview: viewing {subjectProfile?.full_name || 'this learner'}&apos;s read-only
              Student dashboard.
            </span>
            <a className="font-black underline" href="/api/admin/preview?end=1">
              Exit learner preview
            </a>
          </section>
        ) : null}
        {workspace.nextRequiredAction && !readyForLearning ? (
          <section role="alert" className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-black uppercase tracking-widest text-red-800">
              Onboarding incomplete · {workspace.onboardingPercent}% complete
            </p>
            <h1 className="mt-2 text-2xl font-black text-slate-950">
              Next required action: {workspace.nextRequiredAction.title}
            </h1>
            <p className="mt-2 text-slate-700">{workspace.nextRequiredAction.description}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href={workspace.nextRequiredAction.href}
                className="rounded-xl bg-red-700 px-5 py-3 font-black text-white"
              >
                Complete now
              </Link>
              <Link
                href="/lms/onboarding"
                className="rounded-xl border border-red-500 bg-white px-5 py-3 font-black text-slate-950"
              >
                View checklist
              </Link>
            </div>
          </section>
        ) : null}
        {workspace.credentialAlert ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="text-lg font-bold text-slate-950">{workspace.credentialAlert.title}</h2>
            <p className="mt-2 text-slate-700">{workspace.credentialAlert.description}</p>
            <Link href={workspace.credentialAlert.href} className="mt-3 inline-block font-bold text-blue-700 underline">
              {workspace.credentialAlert.title}
            </Link>
          </section>
        ) : null}
        {billingStatus ? (
          <StudentBillingStatusCard status={billingStatus} billingHref="/billing" />
        ) : null}
        {billingRequirement ? (
          <details className="rounded-xl border border-slate-200 p-4">
            <summary className="cursor-pointer font-bold">Payment setup and status</summary>
            <MandatoryBillingSetup requirement={billingRequirement} readOnly={subject.previewing} />
          </details>
        ) : null}
        <details className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="min-h-11 cursor-pointer font-bold text-slate-950">
            Training dates, documents, and hands-on attendance
          </summary>
          <StudentCompletionTasks userId={subjectId} />
          {programEnrollments.some((row: any) =>
            ['hvac-technician', 'hvac', 'hvac-epa-608'].includes(
              String(row.programs?.slug || row.program_slug || ''),
            ),
          ) ? (
            <HvacHandsOnClock />
          ) : null}
        </details>
        <CareerPlan plan={careerPlan} readOnly={subject.previewing} />
        <details className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="min-h-11 cursor-pointer font-bold text-slate-950">
            More: programs, meetings, progress, and career tools
          </summary>
          <div className="mt-4 space-y-6">
            {/* No funding checklist on the student dashboard (owner
                directive, Dec 14, 2026): funding paperwork and WorkOne
                funding steps are handled between Elevate and the funder,
                never assigned to the student here. */}

            {videoMeetings.length > 0 ? (
              <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50 p-5 shadow-sm sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="rounded-xl bg-indigo-700 p-3 text-white">
                    <Video className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-indigo-700">
                      Upcoming video meeting
                    </p>
                    <h2 className="mt-1 text-xl font-black text-slate-950">
                      Meet from your Student Dashboard
                    </h2>
                    <p className="mt-1 text-sm text-slate-700">
                      Camera, microphone, room chat, and screen sharing open securely inside
                      Elevate.
                    </p>
                  </div>
                </div>
                <div className="mt-4 grid gap-3">
                  {videoMeetings.map((meeting) => (
                    <article
                      key={meeting.id}
                      className="flex flex-col gap-3 rounded-xl border border-indigo-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="font-black text-slate-950">{meeting.title}</p>
                        <p className="mt-1 text-sm text-slate-600">
                          {new Date(meeting.starts_at).toLocaleString()} ·{' '}
                          {meeting.duration_minutes} minutes
                        </p>
                      </div>
                      <Link
                        href={`/lms/meetings/${meeting.communication_room_id}`}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-black text-white"
                      >
                        <Video className="h-4 w-4" aria-hidden="true" /> Join room
                      </Link>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-blue-700">
                    Career feed
                  </p>
                  <h2 className="mt-1 text-xl font-black">Opportunities for your next step</h2>
                </div>
                <Link href="/lms/career" className="text-sm font-black text-blue-800 underline">
                  Career Services
                </Link>
              </div>
              {careerMatches?.length ? (
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {careerMatches.map(
                    ({ job, eligibility, reasons, missingCredentials, applyUrl, source }) => (
                      <div key={JSON.stringify([source, job.id])} className="min-w-0 space-y-2">
                        <JobCard job={job} sourceLabel={source || 'Job opportunity'} showApply href={applyUrl ?? '/lms/placement'} />
                        <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                          {eligibility === 'credential_match'
                            ? 'Verified credential match'
                            : 'Explore this opportunity'}
                          {reasons.length ? ` · ${reasons.join('; ')}` : ''}
                          {missingCredentials.length
                            ? ` · Credentials not verified: ${missingCredentials.join(', ')}`
                            : ''}
                          {source ? ` · Jobs sourced by ${source}` : ''}
                        </p>
                      </div>
                    ),
                  )}
                </div>
              ) : (
                <div className="mt-5 rounded-xl bg-slate-50 p-5">
                  <p className="font-bold">
                    {careerMatches === null ? 'Job matches are temporarily unavailable.' : 'No current job matches.'}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    Placement support and career coaching remain available.
                  </p>
                </div>
              )}
            </section>

            <section className="overflow-hidden rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-white to-violet-50 shadow-sm">
              <div className="grid lg:grid-cols-[0.8fr_1.2fr]">
                <div className="overflow-hidden bg-slate-950">
                  <div className="relative aspect-video">
                    <Image
                      src="/images/pages/community-page-2.webp"
                      alt="Elevate school community members collaborating"
                      fill
                      sizes="(min-width: 1024px) 40vw, 100vw"
                      className="object-cover"
                    />
                  </div>
                  <div className="p-6 text-white">
                    <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-200">
                      School &amp; Community Hub
                    </p>
                    <h2 className="mt-2 text-2xl font-black">You belong here</h2>
                    <p className="mt-2 max-w-lg text-sm font-medium leading-6 text-slate-100">
                      Connect with classmates, career circles, school events, and people who can
                      help you move forward.
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6">
                  {[
                    {
                      href: '/lms/community',
                      label: 'Community Feed',
                      detail: 'Join conversations and see what is happening across Elevate.',
                      icon: MessageSquare,
                      tone: 'bg-blue-100 text-blue-800',
                    },
                    {
                      href: '/lms/groups',
                      label: 'Groups & Career Circles',
                      detail: 'Find study groups, cohorts, and professional interests.',
                      icon: Users,
                      tone: 'bg-violet-100 text-violet-800',
                    },
                    {
                      href: '/lms/events',
                      label: 'School Events',
                      detail: 'See workshops, networking events, and upcoming activities.',
                      icon: CalendarDays,
                      tone: 'bg-emerald-100 text-emerald-800',
                    },
                    {
                      href: '/lms/leaderboard',
                      label: 'Achievements',
                      detail: 'Celebrate participation, progress, and community milestones.',
                      icon: Trophy,
                      tone: 'bg-amber-100 text-amber-800',
                    },
                  ].map(({ href, label, detail, icon: Icon, tone }) => (
                    <Link
                      key={href}
                      href={href}
                      className="group rounded-2xl border border-white bg-white/90 p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <span className={`inline-flex rounded-xl p-2.5 ${tone}`}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h3 className="mt-3 font-black text-slate-950 group-hover:text-blue-800">
                        {label}
                      </h3>
                      <p className="mt-1 text-sm leading-6 text-slate-600">{detail}</p>
                    </Link>
                  ))}
                </div>
              </div>
            </section>

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                {programEnrollments.length > 0 && (
                  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                      <h2 className="font-black text-slate-950">My Programs</h2>
                      <Link
                        href="/lms/courses"
                        className="text-sm font-bold text-brand-blue-800 hover:underline"
                      >
                        View courses
                      </Link>
                    </div>
                    <div className="grid gap-4 p-5 sm:grid-cols-2">
                      {programEnrollments.slice(0, 6).map((enrollment: any) => {
                        const slug = String(enrollment.programs?.slug || '');
                        const title = enrollment.programs?.title ?? 'Program';
                        return (
                          <article
                            key={enrollment.id}
                            className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                          >
                            <div className="relative aspect-[16/9] w-full bg-slate-100">
                              <Image
                                src={getProgramCardImage(slug)}
                                alt={`${title} program`}
                                fill
                                sizes="(max-width: 640px) 100vw, 50vw"
                                className="object-cover"
                              />
                            </div>
                            <div className="p-4">
                              <p className="font-bold text-slate-950">{title}</p>
                              <p className="mt-1 text-xs font-semibold capitalize text-slate-700">
                                Program status:{' '}
                                {String(enrollment.status ?? 'recorded').replace(/_/g, ' ')}
                              </p>
                              {slug ? (
                                <a
                                  href={`${MARKETING_HOST}/programs/${slug}`}
                                  className="mt-3 inline-flex text-sm font-bold text-brand-blue-800 hover:underline"
                                >
                                  View program
                                </a>
                              ) : null}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {personalCourseAccess.length > 0 && (
                  <section className="overflow-hidden rounded-2xl border border-blue-200 bg-white">
                    <div className="border-b border-blue-100 bg-blue-50 px-5 py-4">
                      <h2 className="flex items-center gap-2 font-black text-slate-950">
                        <ExternalLink className="h-4 w-4" /> My Assigned Training
                      </h2>
                      <p className="mt-1 text-xs font-medium text-slate-700">
                        These secure training links were assigned directly to your learner account.
                      </p>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {personalCourseAccess.map((course: any, index: number) => (
                        <div
                          key={course.id}
                          className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-950">
                              {course.notes || `HVACR assigned course ${index + 1}`}
                            </p>
                            <p className="mt-1 text-xs font-medium text-slate-700">
                              {course.provider} · Course {course.provider_course_id}
                            </p>
                          </div>
                          <a
                            href={course.activation_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-brand-blue-800"
                          >
                            <ExternalLink className="h-4 w-4" /> Start Training
                          </a>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {externalCourses.length > 0 && (
                  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    <div className="border-b border-slate-100 px-5 py-4">
                      <h2 className="flex items-center gap-2 font-black text-slate-950">
                        <ExternalLink className="h-4 w-4" /> Industry Partner Courses
                      </h2>
                      <p className="mt-1 text-xs font-medium text-slate-700">
                        External course content stays on the approved provider platform; Elevate
                        tracks your completion evidence.
                      </p>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {externalCourses.map((course: any) => {
                        const completion: any = completionByExternalCourseId.get(course.id);
                        const approved = Boolean(completion?.approved_at);
                        const uploaded = Boolean(completion?.certificate_url);
                        return (
                          <div key={course.id} className="px-5 py-4">
                            <div className="flex items-start justify-between gap-4">
                              <div>
                                <p className="font-bold text-slate-950">{course.title}</p>
                                <p className="mt-1 text-xs font-medium text-slate-700">
                                  {course.partner_name}
                                  {course.credential_type ? ` · ${course.credential_type}` : ''}
                                </p>
                                {course.description ? (
                                  <p className="mt-2 text-sm font-medium leading-5 text-slate-700">
                                    {course.description}
                                  </p>
                                ) : null}
                                {course.duration_display ? (
                                  <p className="mt-2 text-xs font-bold text-slate-900">
                                    Expected duration: {course.duration_display}
                                  </p>
                                ) : null}
                                {course.credential_name ? (
                                  <p className="mt-1 text-xs font-bold text-slate-900">
                                    Credential: {course.credential_name}
                                  </p>
                                ) : null}
                                {course.enrollment_instructions ? (
                                  <p className="mt-2 text-xs font-medium leading-5 text-slate-700">
                                    {course.enrollment_instructions}
                                  </p>
                                ) : null}
                              </div>
                              {approved ? (
                                <BadgeCheck className="h-5 w-5 shrink-0 text-green-700" />
                              ) : null}
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <a
                                href={course.external_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-blue-700 px-3 py-2 text-xs font-bold text-white hover:bg-brand-blue-800"
                              >
                                <ExternalLink className="h-3.5 w-3.5" /> Open Course
                              </a>
                              {!approved && (
                                <Link
                                  href={`/lms/external-pathways/${course.id}/upload`}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400 px-3 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50"
                                >
                                  <Upload className="h-3.5 w-3.5" />{' '}
                                  {uploaded ? 'Replace Certificate' : 'Upload Certificate'}
                                </Link>
                              )}
                              <span
                                className={`inline-flex items-center rounded-lg px-3 py-2 text-xs font-bold ${approved ? 'bg-green-100 text-green-900' : uploaded ? 'bg-amber-100 text-amber-950' : 'bg-slate-100 text-slate-800'}`}
                              >
                                {approved
                                  ? 'Approved'
                                  : uploaded
                                    ? 'Under review'
                                    : 'Not submitted'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {recentQuizAttempts.length > 0 && (
                  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    <div className="border-b border-slate-100 px-5 py-4">
                      <h2 className="flex items-center gap-2 font-black text-slate-950">
                        <BarChart2 className="h-4 w-4" /> Recent Practice Scores
                      </h2>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {recentQuizAttempts.map((attempt: any) => (
                        <div key={attempt.id} className="flex items-center gap-4 px-5 py-4">
                          <div
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-black ${attempt.passed ? 'bg-green-100 text-green-900' : 'bg-red-100 text-slate-700'}`}
                          >
                            {Number(attempt.score ?? 0)}%
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-bold text-slate-950">
                              {attempt.quizzes?.title ?? 'Practice Assessment'}
                            </p>
                            <p className="mt-1 text-xs font-semibold text-slate-700">
                              {attempt.passed ? 'Passed' : 'Not passed'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h2 className="font-black text-slate-950">Learning Tools</h2>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                    {learningTools.map((tool) => (
                      <Link
                        key={tool.href}
                        href={tool.href}
                        className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-brand-blue-300 hover:shadow-md"
                      >
                        <div className="relative aspect-[16/9] w-full bg-slate-100">
                          <Image
                            src={tool.image}
                            alt={`${tool.label} learner workspace`}
                            fill
                            sizes="(max-width: 640px) 100vw, 33vw"
                            className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </div>
                        <div className="p-4">
                          <p className="font-black text-slate-950">{tool.label}</p>
                          <p className="mt-1 text-xs font-medium leading-5 text-slate-700">
                            {tool.text}
                          </p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              </div>

              <aside className="space-y-5">
                <section className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h2 className="font-black text-slate-950">Verified Course Progress</h2>
                  <div className="mt-4 space-y-3 text-sm">
                    <Stat
                      label="Lessons complete"
                      value={`${completedLessons} / ${totalLessons || '—'}`}
                    />
                    <Stat label="Course progress" value={`${courseProgress}%`} />
                    <Stat label="Current phase" value={`Phase ${phaseNumber} of 5`} />
                    <Stat label="Certificates" value={String(certifications.length)} />
                  </div>
                </section>

                {certifications.length > 0 && (
                  <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
                    <h2 className="flex items-center gap-2 font-black text-amber-950">
                      <Award className="h-4 w-4" /> Certificates
                    </h2>
                    <div className="mt-4 space-y-3">
                      {certifications.slice(0, 4).map((cert: any) => (
                        <div key={cert.id} className="rounded-xl bg-white p-3">
                          <p className="text-sm font-bold text-slate-950">
                            {cert.course_title ?? 'Certificate'}
                          </p>
                          {cert.issued_at ? (
                            <p className="mt-1 text-xs font-medium text-slate-700">
                              {new Date(cert.issued_at).toLocaleDateString()}
                            </p>
                          ) : null}
                          {cert.verification_status ? (
                            <p className="mt-1 text-xs font-bold capitalize text-amber-800">
                              {String(cert.verification_status).replaceAll('_', ' ')}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    <Link
                      href="/lms/certificates"
                      className="mt-4 inline-flex text-sm font-bold text-amber-950 hover:underline"
                    >
                      View all certificates
                    </Link>
                  </section>
                )}

                {showBilling ? (
                  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    <div className="border-b border-slate-100 px-5 py-4">
                      <h2 className="flex items-center gap-2 font-black text-slate-950">
                        <CreditCard className="h-4 w-4" /> Payments
                      </h2>
                    </div>
                    <div className="p-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                        Recorded paid total
                      </p>
                      <p className="mt-1 text-2xl font-black text-slate-950">
                        ${(paidTotalCents / 100).toFixed(2)}
                      </p>
                      <div className="mt-4 space-y-2">
                        {recentPayments.slice(0, 3).map((payment: any) => (
                          <div
                            key={payment.id}
                            className="flex items-center justify-between gap-3 text-xs"
                          >
                            <span className="capitalize font-medium text-slate-700">
                              {payment.status ?? 'recorded'}
                            </span>
                            <span className="font-bold text-slate-900">
                              ${(Number(payment.amount ?? 0) / 100).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                      <Link
                        href="/lms/payments"
                        className="mt-4 inline-flex text-sm font-bold text-brand-blue-800 hover:underline"
                      >
                        View payment history
                      </Link>
                    </div>
                  </section>
                ) : null}

                <section className="rounded-2xl bg-slate-950 p-5 text-white">
                  <h2 className="font-black text-white">Credential Pathway</h2>
                  <div className="mt-4 space-y-3 text-sm">
                    <PathStep label="Complete all lessons" done={isComplete} />
                    <PathStep
                      label="Pass a knowledge check"
                      done={recentQuizAttempts.some((attempt: any) => attempt.passed)}
                    />
                    <PathStep label="Earn certification" done={certifications.length > 0} />
                  </div>
                </section>
              </aside>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}

function NeutralStudentPortalPreview() {
  const modules = [
    'Onboarding',
    'Documents & Records',
    'Agreements',
    'My Courses',
    'Progress',
    'Assignments',
    'Schedule',
    'Certificates',
    'Career Services',
  ];
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">
            Administrator portal preview
          </p>
          <h1 className="mt-2 text-3xl font-black text-slate-950">Student PWA</h1>
          <p className="mt-2 max-w-3xl text-sm font-medium leading-6 text-slate-700">
            No learner is selected. Select a learner from secured Admin student management to open
            their saved enrollment, payment, progress, and career records in an audited, read-only
            dashboard preview.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="https://admin.elevateforhumanity.org/students"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-950 px-5 py-3 text-sm font-black text-white"
            >
              Select a learner in Admin
            </a>
            <a
              href="https://admin.elevateforhumanity.org/dashboard"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-black text-slate-950"
            >
              Return to Admin dashboard
            </a>
          </div>
        </section>
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((label) => (
            <article
              key={label}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <GraduationCap className="h-5 w-5 text-blue-700" />
              <h2 className="mt-3 font-black text-slate-950">{label}</h2>
              <p className="mt-1 text-sm text-slate-600">
                Available after an authorized learner is selected.
              </p>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="font-medium text-slate-700">{label}</span>
      <span className="font-black text-slate-950">{value}</span>
    </div>
  );
}

function PathStep({ label, done }: { label: string; done: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={`flex h-5 w-5 items-center justify-center rounded-full ${done ? 'bg-green-600' : 'bg-slate-700'}`}
      >
        {done ? <CheckCircle className="h-3 w-3" /> : null}
      </div>
      <span className={done ? 'font-medium text-green-200' : 'font-medium text-slate-100'}>
        {label}
      </span>
    </div>
  );
}

