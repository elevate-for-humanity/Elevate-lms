import HandbookPage from '../../handbook/page';

export const dynamic = 'force-dynamic';

/**
 * The onboarding checklist's handbook step target. This serves the SAME
 * handbook page as /lms/handbook — the handbook presentation plus the
 * acceptance button that records the handbook agreement acceptance the
 * checklist reads — so a learner who follows the checklist (or any older
 * link) to /lms/onboarding/handbook lands on the real completion flow
 * instead of a 404. There is one implementation; this route mounts it, it
 * does not copy it.
 */
export default HandbookPage;
