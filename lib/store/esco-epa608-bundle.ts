/**
 * The self-pay ESCO EPA 608 certification bundle.
 *
 * Elevate for Humanity is a national ESCO test provider: the EPA 608 exam is
 * proctored by Elevate in-house. The bundle pairs the full HVAC / EPA 608
 * course and its practice exams with that proctored ESCO exam, sold as one
 * self-pay product — the same end-to-end shape as a certifying body's own
 * training-plus-exam package.
 *
 * Price is NOT defined here: it is the HVAC program's published self-pay
 * tuition (programs.tuition), read live by the pages that render the offer.
 *
 * SELF-PAY ONLY. Workforce-funded learners (WIOA / WorkOne / WRG / agency)
 * are never sold this bundle and are never charged for testing: their exam
 * is arranged through their funding path. The bundle is not sold inside the
 * LMS; purchase runs through the public enrollment/store surfaces, paid by
 * QuickBooks or PayPal.
 */
export const ESCO_EPA608_BUNDLE = {
  slug: 'epa-608-certification-bundle',
  name: 'EPA 608 Certification Bundle — Course, Practice Exams + Proctored ESCO Exam',
  programSlug: 'hvac-technician',
  programId: '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7',
  courseId: 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201',
  storeHref: '/store/courses/epa-608-certification-bundle',
  enrollHref: '/enroll/hvac-technician',
  includes: [
    {
      title: 'The full HVAC / EPA 608 course',
      text: 'All 21 lessons of the EPA 608 course — Core, Type I, Type II and Type III — with narrated instruction, the illustrated guided-practice workbook, and the interactive manifold-gauge lab.',
    },
    {
      title: 'Four full practice exams',
      text: 'The 25-question EPA practice exams (Core and Types) used inside the course, so the real exam format holds no surprises.',
    },
    {
      title: 'The ESCO EPA 608 exam, proctored by Elevate',
      text: 'Sit the official ESCO EPA Section 608 exam at Elevate with an Elevate proctor — no separate testing-center booking, no second vendor.',
    },
  ],
} as const;
