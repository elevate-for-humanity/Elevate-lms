import { PRESTIGE_COURSE_COVERS } from '../lms/prestige-course-covers.ts';

export const COSMETOLOGY_COURSE_LICENSE = {
  slug: 'prestige-elevation-cosmetology',
  productId: '332d6f82-568d-4ba3-9a96-f5db76c75f02',
  name: 'Prestige Elevation Cosmetology Course',
  courseId: 'a6b0b712-1cf0-475a-ba79-ee2023dea8ec',
  pricePerStudentCents: 27500,
  lessons: 40,
  workbookSections: 40,
  image: PRESTIGE_COURSE_COVERS.cosmetology,
} as const;

export function prestigePurchasedCourseHref(productId: string | null) {
  return productId === COSMETOLOGY_COURSE_LICENSE.productId
    ? `https://lms.elevateforhumanity.org/lms/courses/${COSMETOLOGY_COURSE_LICENSE.courseId}` : null;
}

export function cosmetologyLicenseTotal(seats: number): number {
  if (!Number.isSafeInteger(seats) || seats < 1 || seats > 1000)
    throw new Error('Choose 1 to 1,000 student seats.');
  return seats * COSMETOLOGY_COURSE_LICENSE.pricePerStudentCents;
}
