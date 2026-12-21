/**
 * Single source for the staff/career application position list.
 * The form renders these options and the submit route maps the stored
 * value back to the same label for the applicant's confirmation email —
 * before this module the email printed the raw value ("career_services",
 * or the invented default "general").
 */
export const STAFF_POSITION_OPTIONS = Object.freeze([
  { value: 'instructor', label: 'Instructor' },
  { value: 'admissions', label: 'Admissions Coordinator' },
  { value: 'career_services', label: 'Career Services' },
  { value: 'admin', label: 'Administrative' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'technology', label: 'Technology' },
  { value: 'other', label: 'Other' },
]);

export function staffPositionLabel(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'general') return 'General Interest';
  return STAFF_POSITION_OPTIONS.find((option) => option.value === normalized)?.label ?? 'General Interest';
}
