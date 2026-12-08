import OrientationPage, { metadata } from '../../orientation/page';

export { metadata };
export const dynamic = 'force-dynamic';

/**
 * The onboarding checklist's orientation step target. This serves the SAME
 * orientation page as /lms/orientation — the full orientation content and
 * the acknowledgement whose server action records
 * profiles.orientation_completed — so a learner who follows the checklist
 * (or any older link) to /lms/onboarding/orientation lands on the real
 * completion flow instead of a 404. There is one implementation; this route
 * mounts it, it does not copy it.
 */
export default OrientationPage;
