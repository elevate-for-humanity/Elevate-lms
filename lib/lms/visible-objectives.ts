/**
 * Learner-visible learning objectives.
 *
 * Some stored lessons carry bare curriculum section codes ("3.4.1",
 * "3.4.2", …) in learning_objectives instead of objective text. Those
 * codes are internal cross-references, not objectives, and must never be
 * rendered to a learner as if they were. Real objective text passes
 * through unchanged; repairing the stored text itself is a data fix.
 */
export function visibleObjectives(objectives: unknown): string[] {
  if (!Array.isArray(objectives)) return [];
  return objectives.filter(
    (objective): objective is string =>
      typeof objective === 'string' &&
      objective.trim().length > 0 &&
      !/^\s*\d+(\.\d+)+\s*$/.test(objective),
  );
}
