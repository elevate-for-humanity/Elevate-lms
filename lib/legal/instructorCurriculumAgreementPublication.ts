import 'server-only';
import { createHash } from 'node:crypto';

export interface ApprovedInstructorCurriculumAgreement {
  version: string;
  hash: string;
  approvedAt: string;
  approvalReference: string;
  /** Exact approved text rendered to the signer; SHA-256 over UTF-8 bytes. */
  text: string;
}

const DRAFT_V1_HASH = '46afcab2d33b33cb81804815176d064c898c1c060012f8c016ec1fbbf5742889';

// Intentionally empty. The only repository artifact is the v1.0 draft.
// Add a new version and the exact approved text/hash only after documented
// owner approval. Never publish the draft by editing its existing version.
const approvedAgreements: readonly ApprovedInstructorCurriculumAgreement[] = [];

export function resolveApprovedInstructorCurriculumAgreement(
  row: { version: string; current_version: string | null; document_hash: string | null } | null,
  approvals: readonly ApprovedInstructorCurriculumAgreement[] = approvedAgreements,
): ApprovedInstructorCurriculumAgreement | null {
  if (!row || !row.document_hash || row.version !== row.current_version ||
      row.version === '1.0' || row.document_hash === DRAFT_V1_HASH) return null;
  const matches = approvals.filter(agreement => agreement.version === row.version);
  if (matches.length !== 1) return null;
  const approved = matches[0];
  if (!approved.text.trim() || !approved.approvalReference.trim() ||
      !Number.isFinite(Date.parse(approved.approvedAt)) ||
      approved.hash !== row.document_hash ||
      createHash('sha256').update(approved.text, 'utf8').digest('hex') !== approved.hash) return null;
  return approved;
}

export async function getApprovedInstructorCurriculumAgreement(db: any): Promise<ApprovedInstructorCurriculumAgreement | null> {
  try {
    const { data, error } = await db.from('agreement_versions')
      .select('version,current_version,document_hash')
      .eq('agreement_type', 'instructor_curriculum_ip')
      .eq('is_current', true)
      .maybeSingle();
    // Missing, ambiguous or unreadable rows must never produce a signing form.
    if (error) return null;
    return resolveApprovedInstructorCurriculumAgreement(data);
  } catch {
    return null;
  }
}
