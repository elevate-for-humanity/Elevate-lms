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

// Version 1.0 is the draft and stays unpublishable by design (see the guard
// in resolveApprovedInstructorCurriculumAgreement). Version 2.0 carries the
// identical legal text, owner-approved by Elizabeth Greene on 2026-12-08 and
// released as 2.0 on her direction on 2026-12-09. The text below is the exact
// contents of docs/legal/instructor-curriculum-ip-agreement-v2.md; its
// SHA-256 must equal the entry hash and the current agreement_versions row.
const approvedAgreements: readonly ApprovedInstructorCurriculumAgreement[] = [
  {
    version: '2.0',
    hash: 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926',
    approvedAt: '2026-12-09T03:10:00Z',
    approvalReference:
      'Owner approval by Elizabeth Greene on 2026-12-08 ("Approve the draft as the final agreement"); released as version 2.0 on her direction on 2026-12-09 ("Release it as version 2.0 \u2014 same words").',
    text: `# Proprietary Curriculum and Authorized Instructor License Agreement

**Version:** 2.0
**Status:** FINAL — owner-approved by Elizabeth Greene on 2026-12-08 and released
as version 2.0 on her direction on 2026-12-09. The legal text of this instrument is
identical to the approved 1.0 draft; only the version and status changed.
The signed acceptance recorded in \`license_agreement_acceptances\` for agreement type
\`instructor_curriculum_ip\` version \`2.0\` is the operative acceptance record; the
document hash stored in \`agreement_versions\` must match this file.

**Licensor:** Elevate for Humanity (2Exclusive LLC-S d/b/a Elevate for Humanity Career
and Technical Institute)
**Authorized Instructor:** [instructor legal name, recorded at signing]
**Program:** Elevate HVAC/R Virtual Training Academy

### 1. Intellectual property ownership

All proprietary curriculum, instructional materials, simulations, software,
assessments, workbooks, graphics, videos and instructor resources remain the
property of Elevate for Humanity or its designated legal rights holder, to the
extent legally protectable.

### 2. Limited teaching authorization

The instructor receives a limited, nonexclusive, nontransferable and revocable
authorization to use the curriculum solely for approved Elevate training activities.

### 3. Prohibited activities

Without prior written authorization, the instructor shall not:

- Copy, reproduce, download or redistribute proprietary materials.
- Sell, sublicense or commercially exploit the curriculum.
- Register or claim ownership or copyright over Elevate materials.
- Create unauthorized derivative courses using protected materials.
- Record or distribute protected instructional content.
- Share login credentials or provide unauthorized access.
- Upload confidential course materials to external platforms or AI systems.

### 4. Confidentiality

The instructor agrees to protect nonpublic course content, assessment materials,
software, business information and student records.

This agreement does not prohibit legally protected disclosures or the use of
independently acquired professional knowledge.

### 5. Curriculum contributions

Ownership and assignment of newly commissioned instructional contributions shall be
documented through applicable written intellectual property assignment provisions.

### 6. Termination

Elevate may revoke instructional authorization for violations of this agreement or
upon termination of the instructor relationship, subject to applicable law and
contractual obligations.

### 7. Electronic acknowledgment

By signing, the instructor acknowledges these restrictions and understands that
course access does not transfer intellectual property ownership.

**Instructor signature:** ____________________

**Date:** ____________________

**Authorized Elevate representative:** ____________________

**Date:** ____________________
`,
  },
];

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
