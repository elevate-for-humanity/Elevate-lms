import type { NormalizedEnrollment } from '@/lib/enrollments/getUserEnrollments';
import {
  compareHeroEnrollments,
  type HeroEnrollmentLike,
} from '@/lib/learner/hero-course';

type Assignment = Pick<NormalizedEnrollment, 'source_table' | 'course_id' | 'status'> & {
  assignment_kind?: string;
  enrollment_id?: string;
  created_at?: string;
  updated_at?: string | null;
  course_inferred?: boolean | null;
  progress?: number | null;
  activity_lessons_touched?: number | null;
  activity_lessons_completed?: number | null;
  last_activity_at?: string | null;
  course_ready?: boolean;
};

function asHeroLike(row: Assignment): HeroEnrollmentLike {
  return {
    enrollment_id: row.enrollment_id ?? '',
    source_table: row.source_table,
    course_id: row.course_id,
    status: row.status,
    created_at: row.created_at ?? '',
    updated_at: row.updated_at ?? null,
    course_inferred: row.course_inferred ?? null,
    assignment_kind: row.assignment_kind ?? null,
    progress: row.progress ?? null,
    activity_lessons_touched: row.activity_lessons_touched ?? null,
    activity_lessons_completed: row.activity_lessons_completed ?? null,
    last_activity_at: row.last_activity_at ?? null,
    course_ready: row.course_ready,
  };
}

/** A program registration alone is not an instructional course assignment. */
export function selectTrainingEnrollment<T extends Assignment>(enrollments: readonly T[]): T | null {
  const primary = enrollments.filter(row => row.assignment_kind !== 'secondary');
  // Deterministic pick (Dec 7, 2026): the previous implementation returned
  // whichever active row the caller happened to list first, so the chosen
  // course could change with the input order. Candidates now go through
  // the shared hero ordering — partner delivery first, an enrolled course
  // before a program-inferred one, the learner's real course activity
  // within a tier, then enrollment recency, id tiebreak.
  const active = primary.filter(row =>
    Boolean(row.course_id) && ['active', 'enrolled', 'in_progress'].includes(row.status.toLowerCase()),
  );
  const orderedActive = [...active].sort((a, b) =>
    compareHeroEnrollments(asHeroLike(a), asHeroLike(b)),
  );
  if (orderedActive.length) return orderedActive[0];
  const completed = primary.filter(row =>
    Boolean(row.course_id) && row.status.toLowerCase() === 'completed',
  );
  const orderedCompleted = [...completed].sort((a, b) =>
    compareHeroEnrollments(asHeroLike(a), asHeroLike(b)),
  );
  return orderedCompleted[0] ?? null;
}
