import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Partner onboarding completeness must never hinge on a syllabus upload:
// the pinned incident was a duplicate 'syllabus' document blocking a barber
// partner's onboarding. The requirement lists were restructured into
// lib/program-holder/document-requirements.ts (PR #3370), so the contract
// pins that source of truth: no required list may carry a 'syllabus'
// document type or a bare 'Syllabus' label, and onboarding status must
// derive completeness from requiredProgramHolderDocuments alone.
describe('Program holder syllabus ownership', () => {
  it('does not block partner onboarding on a duplicate syllabus upload', () => {
    const requirements = readFileSync('lib/program-holder/document-requirements.ts', 'utf8');
    const status = readFileSync('lib/program-holder/onboarding-status.ts', 'utf8');

    expect(requirements).not.toContain("{ type: 'syllabus'");
    expect(requirements).not.toContain("label: 'Syllabus'");
    expect(status).toContain('requiredProgramHolderDocuments');
    expect(status).toContain(
      'const requiredDocsComplete = missingRequiredDocuments.length === 0',
    );
    expect(status).not.toContain("document_type === 'syllabus'");
  });
});
