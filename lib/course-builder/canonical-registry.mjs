/**
 * Course Builder consolidation registry — Item 6 (PARIS unification).
 *
 * BEFORE (Dec 6, 2026 unified audit §6 + live baseline §6): eleven named
 * user-facing builder entry points (exactly one canonical), eight API
 * submission/control families spanning three queue generations
 * (course_generation_* / video+ai generation tables / ultimate_*), and a
 * cron poller. Legacy tables were empty in production but their writer
 * functions were still live code that could enqueue new work into queues
 * no worker drains.
 *
 * AFTER: every entry point below carries a disposition. Anything that
 * submits a build goes through the ONE canonical path:
 *   UI      /studio/courses
 *   API     /api/admin/ultimate-course-builder (+ /api/internal/.../execute)
 *   Service lib/course-builder/canonical-service.mjs (what agents call)
 *   Queue   public.ultimate_course_builds + public.ultimate_build_jobs
 *   Worker  lib/ultimate-course-builder/worker (ultimate durable worker)
 */

export const CANONICAL_BUILDER = Object.freeze({
  ui: '/studio/courses',
  api: '/api/admin/ultimate-course-builder',
  internalApi: '/api/internal/ultimate-course-builder/execute',
  service: 'lib/course-builder/canonical-service.mjs',
  queueTables: Object.freeze(['ultimate_course_builds', 'ultimate_build_jobs']),
  worker: 'lib/ultimate-course-builder/worker',
});

/** The eleven user-facing entry points from the Dec 6 audit (§6.1/§6.2). */
export const BUILDER_ENTRY_POINTS = Object.freeze([
  { id: 'studio-courses', path: '/studio/courses', kind: 'ui',
    disposition: 'canonical', target: null,
    reason: 'The canonical operational Course Builder (Dev Studio). Kept as the one builder.' },
  { id: 'course-builder', path: '/course-builder', kind: 'ui',
    disposition: 'redirect', target: '/studio/courses',
    reason: 'Compatibility entry only; already a redirect stub to the canonical builder.' },
  { id: 'course-studio', path: '/course-studio', kind: 'ui',
    disposition: 'redirect', target: '/studio/courses',
    reason: 'Compatibility entry only; already a redirect stub to the canonical builder.' },
  { id: 'ai-studio', path: '/ai-studio', kind: 'ui',
    disposition: 'redirect', target: '/studio',
    reason: 'Legacy PWA/bookmark entry; redirects to the single Admin AI workspace that hosts the canonical builder.' },
  { id: 'cfd-studio', path: '/cfd-studio', kind: 'ui',
    disposition: 'redirect', target: '/studio/cfd',
    reason: 'CFD is a different product surface inside the same Studio shell; not a course builder. Redirect stub kept, recorded so it is never counted as a builder again.' },
  { id: 'curriculum', path: '/curriculum', kind: 'ui',
    disposition: 'kept-non-builder', target: null,
    reason: 'Curriculum management/upload for EXISTING courses (read + metadata). It submits no build and writes no queue; new-course authoring happens only in the canonical builder.' },
  { id: 'course-import', path: '/course-import', kind: 'ui',
    disposition: 'kept-non-builder', target: null,
    reason: 'SCORM package import of externally authored courses. Import is not generation: it enqueues no build job in any generation queue.' },
  { id: 'career-courses', path: '/career-courses', kind: 'ui',
    disposition: 'kept-non-builder', target: null,
    reason: 'Career-course catalog management surface. Its former parallel generation entries are retired at the API layer (see API_FAMILIES); the surface itself manages records and submits no build.' },
  { id: 'course-management', path: '/courses (+ /instructor/courses, /staff-portal/courses, /programs/[code]/courses)', kind: 'ui',
    disposition: 'kept-non-builder', target: null,
    reason: 'Course management/listing surfaces. They edit records on existing courses and never enqueue a build.' },
  { id: 'lms-builder-signpost', path: 'apps/lms/app/builder', kind: 'ui',
    disposition: 'kept-non-builder', target: null,
    reason: 'Portal signpost page linking out to the admin builder; contains no builder and submits nothing.' },
  { id: 'marketing-demo', path: 'apps/marketing/app/apps/course-builder (+ /store/course-builder)', kind: 'ui',
    disposition: 'kept-demo', target: null,
    reason: 'Sales demo of the builder as a sold product, behind /api/apps/course-builder with sample data. Never wired to production builds; kept explicitly labeled as a demo.' },
]);

/** The eight API submission/control families from the Dec 6 audit (§6.3), plus the LMS-side extras the audit names. */
export const API_FAMILIES = Object.freeze([
  { id: 'ultimate-api', path: '/api/admin/ultimate-course-builder',
    disposition: 'canonical', target: null,
    reason: 'The canonical submission/control API for the ultimate durable worker.' },
  { id: 'internal-ultimate-api', path: '/api/internal/ultimate-course-builder/execute',
    disposition: 'canonical', target: null,
    reason: 'Internal execution entry to the same ultimate system; same queue, same worker.' },
  { id: 'dev-studio-course-routes', path: '/api/admin/dev-studio/{chat,course-edit,courses/health}',
    disposition: 'canonical-adapter', target: '/api/admin/ultimate-course-builder',
    reason: 'Dev Studio course routes read/write only the ultimate tables (ultimate-course-control); they are adapters over the canonical queue, not a second queue.' },
  { id: 'admin-course-builder-api', path: '/api/admin/course-builder',
    disposition: 'kept-non-builder', target: null,
    reason: 'Course Factory-era authoring/registry/read routes (compile, credential, curriculum, registry, review…). None of them enqueue work into a legacy generation queue; build submission is the ultimate API only. Recorded so the family is inventoried, not silently parallel.' },
  { id: 'ai-builder-chat', path: '/api/admin/courses/ai-builder',
    disposition: 'kept-non-builder', target: null,
    reason: 'Conversational draft assistant: returns course JSON in chat for human review. It persists no course and enqueues no job in any queue.' },
  { id: 'admin-generate-course', path: '/api/admin/generate-course',
    disposition: 'retired', target: '/api/admin/ultimate-course-builder',
    reason: 'Standalone blueprint generation that bypassed the durable queue. POST now returns 410 with the canonical path; blueprints are produced inside the canonical builder.' },
  { id: 'program-generation', path: '/api/admin/programs/[programId]/{auto-generate-course,builder}',
    disposition: 'retired', target: '/api/admin/ultimate-course-builder',
    reason: 'auto-generate-course POST ran the parallel Course Factory path outside the ultimate queue — retired with 410. The builder PATCH endpoint only upserts program records (outcomes/credentials/modules metadata); it enqueues no build and is kept as program management.' },
  { id: 'cron-poller', path: '/api/cron/process-course-builder-jobs',
    disposition: 'canonical-adapter', target: '/api/admin/ultimate-course-builder',
    reason: 'Cron wake path only: its handler (lib/jobs/handlers/course-build) calls requestCanonicalGeneration into the ultimate system. It owns no queue of its own in the consolidated path.' },
  { id: 'lms-generate-course', path: 'apps/lms/app/api/ai/generate-course',
    disposition: 'retired', target: '/api/admin/ultimate-course-builder',
    reason: 'Build modes (course/module/lesson) returned 410 — course building is admin-side and canonical. Non-build modes (quiz/objectives/images) are learner content tools, not builders, and are untouched.' },
  { id: 'lms-ultimate', path: 'apps/lms/app/api/ultimate/courses',
    disposition: 'kept-non-builder', target: null,
    reason: 'Learner-side read surface over published ultimate courses; submits nothing.' },
]);

/** Legacy queue generations: no new work may be enqueued into these tables. */
export const LEGACY_QUEUE_TABLES = Object.freeze([
  'course_generation_jobs', 'course_generation_logs',
  'video_generation_jobs', 'ai_generation_tasks',
  'curriculum_generation_runs', 'curriculum_generation_lessons',
  'course_builder_deliveries',
]);

/** Former writer functions into legacy queues, with their disposition. */
export const LEGACY_WRITERS = Object.freeze([
  { fn: 'autoGenerateNewProgram', file: 'lib/ai/workforce-gap-scanner.ts',
    table: 'course_generation_jobs', disposition: 'retired',
    reason: 'Gap-scan draft creation now stops at the recommendation; course creation goes through the canonical service.' },
  { fn: 'createDraftJobsFromGaps', file: 'lib/ai/course-gap-detection.ts',
    table: 'course_generation_jobs', disposition: 'retired',
    reason: 'Same legacy queue; retired with the same guard.' },
  { fn: 'queueCourseVideoGeneration', file: 'lib/video/auto-video-generator.ts',
    table: 'video_generation_jobs', disposition: 'retired',
    reason: 'Video work is a stage of the canonical ultimate worker (media role), not a separate queue.' },
]);

export const RETIRED_ENTRY_POINT_CODE = 'RETIRED_COURSE_BUILDER_ENTRY_POINT';
export const LEGACY_QUEUE_RETIRED_CODE = 'LEGACY_COURSE_GENERATION_QUEUE_RETIRED';
