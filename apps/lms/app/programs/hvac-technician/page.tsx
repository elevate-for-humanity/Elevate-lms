import type { Metadata } from 'next';
import HvacCoursePage from './course/page';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HVAC Technician',
  description:
    'HVAC technician training with EPA Section 608 preparation, safety, diagnostics, and hands-on learning.',
};

/**
 * Parent segment for /programs/hvac-technician on the LMS host. Renders the
 * same course-home entry as the course page (same server lookup, same
 * enrollment-required state for learners without an enrollment) so the
 * segment itself loads instead of 404ing.
 */
export default HvacCoursePage;
