/**
 * Cleanup guard for the nightly application-snags synthetic acceptance spec.
 *
 * Pure, dependency-free logic (unit-tested in
 * tests/unit/application-snags-cleanup-guard.test.ts) so the destructive
 * part of the spec can be verified without a database:
 *
 * - A cleanup subject is ONLY an exact-run disposable identity on the
 *   reserved `@qa.invalid` domain (see lib/qa/is-qa-e2e-identity.ts). Any
 *   other email is refused before a single delete is planned.
 * - Rows are deleted in foreign-key order: children (shifts, placements,
 *   documents, links) before parents (enrollments, applications,
 *   organizations), profiles last, the Auth user after profiles.
 * - A row may only be deleted when it is owned by the QA subject: either
 *   its owner email is the subject email, or it was registered by id while
 *   the spec created/found it under that subject. Rows carrying a
 *   different (non-QA) owner email are refused, never deleted.
 */

export type QaCleanupRow = {
  table: string;
  id: string;
  /** Owner email read back from the row, when the table carries one. */
  ownerEmail?: string | null;
  /** True when the spec registered this exact id under the QA subject. */
  registeredById?: boolean;
};

/** FK-safe deletion order. Unknown tables sort after known ones, before profiles. */
export const QA_CLEANUP_TABLE_ORDER: readonly string[] = [
  'progress_entries',
  'apprentice_placements',
  'enrollment_requirements',
  'documents',
  'program_holder_documents',
  'program_holder_students',
  'course_enrollments',
  'onboarding_progress',
  'orientation_completions',
  'license_agreement_acceptances',
  'handbook_acknowledgments',
  'review_queue',
  'notifications',
  'notification_outbox',
  'staff_notifications',
  'partner_users',
  'partner_documents',
  'partner_program_access',
  'host_shop_partnerships',
  'shop_staff',
  'shop_supervisors',
  'program_holder_programs',
  'apprentices',
  'program_enrollments',
  'workone_survey_responses',
  'applications',
  'host_shop_applications',
  'barbershop_partner_applications',
  'partner_applications',
  'program_holder_applications',
  'application_intake',
  'program_holders',
  'partners',
  'host_shops',
  'shops',
  'profiles',
];

export function isQaCleanupEmail(email: string | null | undefined): boolean {
  return String(email || '').trim().toLowerCase().endsWith('@qa.invalid');
}

/** Throws unless `email` is a disposable QA identity. Returns it normalized. */
export function assertQaCleanupSubject(email: string | null | undefined): string {
  const normalized = String(email || '').trim().toLowerCase();
  if (!isQaCleanupEmail(normalized) || normalized.startsWith('@')) {
    throw new Error(
      `Refusing synthetic cleanup for non-QA subject "${normalized || '(empty)'}": ` +
        'only exact-run @qa.invalid identities may be deleted',
    );
  }
  return normalized;
}

/**
 * Decide whether one row may be deleted for `subjectEmail`.
 * Refuses: non-QA subjects, rows owned by a different email, and rows that
 * carry no owner email and were not registered by id under the subject.
 */
export function assertRowDeletableForSubject(row: QaCleanupRow, subjectEmail: string): void {
  const subject = assertQaCleanupSubject(subjectEmail);
  if (!row.table || !row.id) {
    throw new Error('Refusing synthetic cleanup for a row without table/id');
  }
  const owner = String(row.ownerEmail || '').trim().toLowerCase();
  if (owner) {
    if (owner !== subject) {
      throw new Error(
        `Refusing to delete ${row.table}/${row.id}: owner "${owner}" is not the QA subject "${subject}"`,
      );
    }
    return;
  }
  if (!row.registeredById) {
    throw new Error(
      `Refusing to delete ${row.table}/${row.id}: no owner email and not registered by id under "${subject}"`,
    );
  }
}

/**
 * Plan deletions for one QA subject: validates every row, dedupes by
 * table+id, and returns rows in FK-safe order (children first).
 */
export function planQaCleanup(rows: QaCleanupRow[], subjectEmail: string): QaCleanupRow[] {
  const subject = assertQaCleanupSubject(subjectEmail);
  const seen = new Set<string>();
  const unique: QaCleanupRow[] = [];
  for (const row of rows) {
    assertRowDeletableForSubject(row, subject);
    const key = `${row.table}:${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  const rank = (table: string) => {
    const index = QA_CLEANUP_TABLE_ORDER.indexOf(table);
    return index === -1 ? QA_CLEANUP_TABLE_ORDER.length - 1 : index;
  };
  return unique.sort((a, b) => rank(a.table) - rank(b.table) || a.table.localeCompare(b.table));
}
