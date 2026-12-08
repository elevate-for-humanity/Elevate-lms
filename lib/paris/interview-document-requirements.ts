import { learnerDocumentApplies } from '@/lib/apprenticeship/document-checklist';
import { documentTypeLabel } from '@/lib/program-holder/status-labels';

export type InterviewDocumentRequirement = {
  id: string;
  document_type: string;
  name?: string | null;
  required?: boolean | null;
  is_required?: boolean | null;
  due_stage?: string | null;
  program_id?: string | null;
};

/**
 * The PARIS application interview is an intake surface: applicants are asked
 * only for documents that belong to the APPLICATION stage. Enrollment-stage
 * requirements (the document_requirements default) are collected later, in
 * the enrollment/onboarding checklist — demanding them at intake was the
 * Dec 7, 2026 sweep defect (11 of 12 slots "Required" at the inquiry stage,
 * including a physical exam, SS card, transcript and income proof).
 *
 * Rules, mirroring the correctly-scoped read in
 * lib/paris/application-self-service.ts:
 * - stage: only rows with due_stage null or 'application' are intake
 *   documents, whether generic or program-specific;
 * - scope: learnerDocumentApplies drops funding-family documents when agency
 *   funding does not apply and beauty-unrelated documents for beauty
 *   apprenticeships;
 * - dedupe: one slot per document_type — when a generic row and a
 *   program-specific row describe the same document (the duplicate
 *   proof-of-address / photo-ID slots), the program-specific row wins.
 */
export function selectInterviewDocumentRequirements<T extends InterviewDocumentRequirement>(
  rows: readonly T[],
  scope: { programSlug?: string | null; fundingDocumentsApply?: boolean },
): T[] {
  const applies = (row: T) =>
    (!row.due_stage || row.due_stage === 'application') &&
    learnerDocumentApplies(row.document_type, {
      programSlug: scope.programSlug ?? null,
      fundingDocumentsApply: scope.fundingDocumentsApply ?? false,
    });

  const byType = new Map<string, T>();
  for (const row of rows) {
    if (!applies(row)) continue;
    const key = String(row.document_type || '').trim().toLowerCase();
    if (!key) continue;
    const existing = byType.get(key);
    if (!existing || (!existing.program_id && row.program_id)) byType.set(key, row);
  }
  return [...byType.values()].sort((a, b) =>
    String(a.document_type).localeCompare(String(b.document_type)),
  );
}

/** Consistent slot title: the row's own name, else a human document label. */
export function interviewDocumentTitle(requirement: InterviewDocumentRequirement): string {
  const name = String(requirement.name ?? '').trim();
  return name || documentTypeLabel(requirement.document_type);
}
