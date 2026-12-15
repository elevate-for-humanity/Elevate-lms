import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requiredProgramHolderDocuments } from '@/lib/program-holder/document-requirements';

describe('Program holder syllabus ownership', () => {
  it('uses the canonical checklist for partner onboarding rather than a duplicate syllabus upload', () => {
    const source = readFileSync('lib/program-holder/onboarding-status.ts', 'utf8');
    expect(source).toContain('requiredProgramHolderDocuments(isHvac, features)');
    expect(source).toContain('!approvedTypes.has(requirement.type)');
    expect(source).toContain('requiredDocsComplete = missingRequiredDocuments.length === 0');
    const requiredTypes = requiredProgramHolderDocuments(false).map(item => item.type);
    expect(requiredTypes).toEqual([
      'government_id',
      'business_registration',
      'insurance',
      'w9',
      'training_plan',
    ]);
    expect(requiredTypes).not.toContain('syllabus');
    expect(requiredTypes.filter(type => type === 'training_plan')).toHaveLength(1);
  });

  it('preserves the account-specific insurance exemption without removing the training plan', () => {
    const requiredTypes = requiredProgramHolderDocuments(false, { insurance_required: false })
      .map(item => item.type);
    expect(requiredTypes).not.toContain('insurance');
    expect(requiredTypes).toContain('business_registration');
    expect(requiredTypes).toContain('training_plan');
    expect(requiredTypes).not.toContain('syllabus');
  });
});
