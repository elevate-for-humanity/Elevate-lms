import { describe, it, expect, vi } from 'vitest';
import { customerCandidateEnabled } from '@/lib/invicta/customer-candidate-feature';

// Mock the environment variable to simulate the production setup
vi.mock('@/lib/env', () => ({
  ENV: {
    INVICTA_CUSTOMER_CANDIDATE_ENABLED: 'true',
  },
}));

describe('customerCandidateEnabled', () => {
  it('should return true for the specific owner in production', () => {
    const ownerId = '964dc85a-bce8-4e67-92eb-198ffafb2384';
    const result = customerCandidateEnabled(ownerId);
    expect(result).toBe(true);
  });

  it('should return false for any other user', () => {
    const ownerId = 'other-user-id';
    const result = customerCandidateEnabled(ownerId);
    expect(result).toBe(false);
  });
});