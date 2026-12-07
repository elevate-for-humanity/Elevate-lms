import { describe, expect, it } from 'vitest';
import {
  isPhotoRequirementType,
  requirementGatesProgression,
} from '@/lib/apprenticeship/document-checklist';

// Owner policy (Dec 7, 2026): the photo ID / selfie item is still
// requested and tracked, but it never gates a student's progression.
describe('photo requirement gate classification', () => {
  it.each(['government_id', 'identity', 'photo_id', 'selfie', ' Government_ID '])(
    'treats %s as the photo item',
    (type) => {
      expect(isPhotoRequirementType(type)).toBe(true);
    },
  );

  it.each(['ssn_card', 'social_security_card', 'hs_diploma_or_ged', 'proof_of_address', 'proof_of_residency', 'income_verification', 'drug_screen', 'background_check', '', null, undefined])(
    'does not treat %s as the photo item',
    (type) => {
      expect(isPhotoRequirementType(type)).toBe(false);
    },
  );

  it('photo rows never gate progression, under either key name', () => {
    expect(requirementGatesProgression({ requirement_type: 'government_id' })).toBe(false);
    expect(requirementGatesProgression({ requirement_type: 'identity' })).toBe(false);
    expect(requirementGatesProgression({ document_type: 'photo_id' })).toBe(false);
    expect(requirementGatesProgression({ document_type: 'selfie' })).toBe(false);
  });

  it('every non-photo requirement still gates progression', () => {
    expect(requirementGatesProgression({ requirement_type: 'ssn_card' })).toBe(true);
    expect(requirementGatesProgression({ requirement_type: 'hs_diploma_or_ged' })).toBe(true);
    expect(requirementGatesProgression({ document_type: 'proof_of_address' })).toBe(true);
    expect(requirementGatesProgression({})).toBe(true);
  });
});
