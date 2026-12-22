import { describe, expect, it } from 'vitest';
import {
  classifyProgramDelivery,
  type DeliveryProgram,
  type DeliveryCourse,
} from '@/lib/lms/program-delivery-inventory';
const program = (extra: Partial<DeliveryProgram> = {}): DeliveryProgram => ({
  id: 'program-1',
  title: 'Startup',
  slug: 'business-startup',
  status: 'published',
  is_active: true,
  archived_at: null,
  has_lms_course: true,
  delivery_model: 'internal_lms',
  ...extra,
});
const course = (extra: Partial<DeliveryCourse> = {}): DeliveryCourse => ({
  id: 'course-1',
  program_id: 'program-1',
  is_active: true,
  status: 'published',
  ...extra,
});
describe('active program delivery inventory', () => {
  it('includes an internal program without a course and calls for link/curriculum review', () => {
    const [result] = classifyProgramDelivery([program()], []);
    expect(result).toMatchObject({ linkedActiveCourses: 0, disposition: 'internal-course-review' });
    expect(result.finding).toContain('no active linked course');
  });
  it.each(['partner_managed', 'scorm_external', 'external_admin'])(
    'requires external verification rather than declaring %s missing a class',
    (delivery_model) => {
      const [result] = classifyProgramDelivery(
        [program({ delivery_model, has_lms_course: false })],
        [],
      );
      expect(result.disposition).toBe('external-verification');
      expect(result.finding).toContain('No internal class is assumed missing');
    },
  );
  it('surfaces an external delivery and LMS-flag contradiction without changing records', () => {
    const records = [program({ delivery_model: 'partner_managed', has_lms_course: true })];
    const before = structuredClone(records);
    const [result] = classifyProgramDelivery(records, []);
    expect(result.disposition).toBe('delivery-identity-review');
    expect(records).toEqual(before);
  });
  it('surfaces unspecified or contradictory internal delivery', () => {
    expect(
      classifyProgramDelivery([program({ delivery_model: null })], [course()])[0].disposition,
    ).toBe('delivery-identity-review');
    expect(
      classifyProgramDelivery([program({ has_lms_course: false })], [course()])[0].disposition,
    ).toBe('delivery-identity-review');
  });
  it('excludes archived programs even when their active flag remains true', () => {
    expect(
      classifyProgramDelivery(
        [
          program({ status: 'archived' }),
          program({ archived_at: '2026-12-01' }),
          program({ is_active: false }),
        ],
        [],
      ),
    ).toEqual([]);
  });
  it('counts active linked courses separately from published links, excluding inactive and archived courses', () => {
    const [result] = classifyProgramDelivery(
      [program()],
      [
        course(),
        course({ id: 'draft', status: 'draft' }),
        course({ id: 'inactive', is_active: false }),
        course({ id: 'archived', status: 'archived' }),
        course({ id: 'other-program', program_id: 'other' }),
      ],
    );
    expect(result).toMatchObject({
      linkedActiveCourses: 2,
      linkedPublishedCourses: 1,
      disposition: 'linked-course-review',
    });
    expect(result.finding).toContain('does not establish readiness');
  });
  it('counts a canonical course reached only through the shared program_courses bridge', () => {
    const [result] = classifyProgramDelivery(
      [program()],
      [course({ program_id: 'another-program' })],
      [{ program_id: 'program-1', course_id: 'course-1' }],
    );
    expect(result).toMatchObject({
      linkedActiveCourses: 1,
      linkedPublishedCourses: 1,
      disposition: 'linked-course-review',
    });
  });
  it('deduplicates a direct owner and repeated bridge links to the same course', () => {
    const [result] = classifyProgramDelivery(
      [program()],
      [course()],
      [
        { program_id: 'program-1', course_id: 'course-1' },
        { program_id: 'program-1', course_id: 'course-1' },
      ],
    );
    expect(result.linkedActiveCourses).toBe(1);
    expect(result.linkedPublishedCourses).toBe(1);
  });
  it('allows one active canonical course to serve multiple programs without reassigning ownership', () => {
    const programs = [program(), program({ id: 'program-2', slug: 'shared-business' })];
    const results = classifyProgramDelivery(
      programs,
      [course()],
      [{ program_id: 'program-2', course_id: 'course-1' }],
    );
    expect(results.map((row) => row.linkedActiveCourses)).toEqual([1, 1]);
  });
  it('ignores unknown legacy IDs and bridges to inactive or archived canonical courses', () => {
    const [result] = classifyProgramDelivery(
      [program()],
      [course({ is_active: false }), course({ id: 'archived', status: 'archived' })],
      [
        { program_id: 'program-1', course_id: 'course-1' },
        { program_id: 'program-1', course_id: 'archived' },
        { program_id: 'program-1', course_id: 'legacy-only-training-course' },
      ],
    );
    expect(result).toMatchObject({
      linkedActiveCourses: 0,
      linkedPublishedCourses: 0,
      disposition: 'internal-course-review',
    });
  });
});
