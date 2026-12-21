/**
 * Informational copy, deliberately separate from CERT_PROVIDERS and checkout.
 * A proctor assignment notification is on record; accepted assignment, current
 * subject access and appointment availability have not been verified. Do not
 * turn this record into an active provider or invent an exam fee.
 */
export const ASE_ENTRY_LEVEL_INFORMATION = {
  kind: 'information-only',
  id: 'ase-entry-level',
  title: 'ASE Entry-Level testing',
  availability:
    'Contact Elevate to confirm current testing availability, eligible subjects, candidate requirements, appointment dates and fees.',
  credential:
    'ASE Entry-Level certification is earned by passing the applicable Entry-Level exam. Completing an Elevate course does not automatically award an ASE credential.',
  professionalPreparation:
    'Our Diesel Mechanic program includes preparation for professional ASE Medium/Heavy Truck T-series exams. Professional ASE certification has separate exam and qualifying work-experience requirements.',
  contactHref: '/contact',
  programHref: '/programs/diesel-mechanic',
} as const;
