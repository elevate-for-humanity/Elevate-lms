/** Course records alone cannot inventory a catalog: some programs have no course link. */
export type DeliveryProgram = {
  id: string;
  title: string;
  slug: string;
  status: string | null;
  is_active: boolean | null;
  archived_at: string | null;
  has_lms_course: boolean | null;
  delivery_model: string | null;
};
export type DeliveryCourse = {
  id: string;
  program_id: string | null;
  is_active: boolean | null;
  status: string | null;
};
export type ProgramDeliveryInventoryRow = {
  programId: string;
  title: string;
  slug: string;
  deliveryModel: string | null;
  hasLmsCourse: boolean | null;
  linkedActiveCourses: number;
  linkedPublishedCourses: number;
  disposition:
    | 'internal-course-review'
    | 'external-verification'
    | 'delivery-identity-review'
    | 'linked-course-review';
  finding: string;
};

const EXTERNAL_MODELS = new Set(['partner_managed', 'scorm_external', 'external_admin']);

/** Classify delivery evidence without deciding that an external program is missing a class. */
export function classifyProgramDelivery(
  programs: DeliveryProgram[],
  courses: DeliveryCourse[],
): ProgramDeliveryInventoryRow[] {
  const activeCounts = new Map<string, { active: number; published: number }>();
  for (const course of courses) {
    if (course.is_active !== true || course.status === 'archived' || !course.program_id) continue;
    const count = activeCounts.get(course.program_id) ?? { active: 0, published: 0 };
    count.active++;
    if (course.status === 'published') count.published++;
    activeCounts.set(course.program_id, count);
  }
  return programs
    .filter(
      (program) =>
        program.is_active === true && program.archived_at === null && program.status !== 'archived',
    )
    .map((program) => {
      const count = activeCounts.get(program.id) ?? { active: 0, published: 0 };
      let disposition: ProgramDeliveryInventoryRow['disposition'];
      let finding: string;
      const external = EXTERNAL_MODELS.has(program.delivery_model ?? '');
      if (!program.delivery_model || (!external && program.delivery_model !== 'internal_lms')) {
        disposition = 'delivery-identity-review';
        finding =
          'Confirm the delivery model and course identity before creating, linking, or evaluating curriculum.';
      } else if (
        (external && program.has_lms_course === true) ||
        (program.delivery_model === 'internal_lms' && program.has_lms_course === false) ||
        (program.has_lms_course === false && count.active > 0)
      ) {
        disposition = 'delivery-identity-review';
        finding =
          'The delivery model, LMS flag, or active course links disagree. Verify whether delivery is internal, external, or blended; preserve current records.';
      } else if (external) {
        disposition = 'external-verification';
        finding =
          'Verify the provider or external course, learner access, interactive practice, assignments, and completion evidence. No internal class is assumed missing.';
      } else if (count.active === 0) {
        disposition = 'internal-course-review';
        finding =
          'Internal LMS delivery is recorded, but no active linked course was found. Verify the course link and curriculum before building or publishing.';
      } else {
        disposition = 'linked-course-review';
        finding =
          'Active course links exist. Review their content and learner runtime evidence below; a course link does not establish readiness.';
      }
      return {
        programId: program.id,
        title: program.title,
        slug: program.slug,
        deliveryModel: program.delivery_model,
        hasLmsCourse: program.has_lms_course,
        linkedActiveCourses: count.active,
        linkedPublishedCourses: count.published,
        disposition,
        finding,
      };
    });
}
