/**
 * Career-services route classification for the learner workspace layout.
 *
 * Owner rule (Dec 22, 2026): Career Services is not behind the
 * paid-and-approved admission gate. A signed-in learner with an active or
 * completed enrollment reaches these routes under the lighter
 * career-services enrollment check in approved-paid-admission.mjs
 * (hasCareerServicesEnrollment) instead of the full
 * hasApprovedPaidLearnerEnrollment gate the rest of the workspace keeps.
 * Career help — finding work, building the resume, applying — must not
 * wait on back-office payment, funding-verification, or approval
 * paperwork.
 *
 * Every entry is a PREFIX route: each subtree is career-services process
 * end to end — the Career Services home and its nested steps
 * ('/lms/career/job-ready'), the resume builder, the placement board, and
 * the job feed with its detail pages ('/lms/jobs/<id>'). The credential
 * upload step of the credential-to-resume flow ('/lms/certification/
 * upload') is already an admission route in admission-routes.mjs; the
 * resume it prompts for is built here, under '/lms/resume-builder'.
 *
 * The trailing slash in the prefix test keeps lookalike routes
 * ('/lms/careers', '/lms/job') OUT: only a real path boundary matches.
 */
export const CAREER_SERVICES_PREFIX_ROUTES = [
  '/lms/career',
  '/lms/resume-builder',
  '/lms/placement',
  '/lms/jobs',
];

/** Every career-services route root. */
export const CAREER_SERVICES_ROUTES = [...CAREER_SERVICES_PREFIX_ROUTES];

export function isCareerServicesRoute(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  return CAREER_SERVICES_PREFIX_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}
