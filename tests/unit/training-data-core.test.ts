import { describe, expect, it } from 'vitest';
// @ts-ignore - plain ESM module under scripts/
import { gatePairs, assignSplit, normalizePair } from '../../scripts/training-data/core.mjs';

const clean = {
  instruction: 'Build a lesson on clipper maintenance for barber students',
  input: 'Course: Barber Apprenticeship',
  output: 'Step one: unplug the clipper. '.repeat(20),
  source_type: 'course_lesson',
  source_id: 'lesson-1',
  outcome_evidence: { course_id: 'c1' },
  created_at: '2026-12-01T00:00:00Z',
};

describe('training-data core gates', () => {
  it('keeps a clean, evidenced pair and assigns a stable split', () => {
    const { kept, rejected } = gatePairs([clean]);
    expect(rejected).toHaveLength(0);
    expect(kept).toHaveLength(1);
    expect(assignSplit(normalizePair(clean))).toBe(kept[0].split);
  });

  it('rejects a pair containing an email address', () => {
    const dirty = { ...clean, source_id: 'lesson-2', output: 'Contact someone@example.com. ' + 'x'.repeat(250) };
    const { kept, rejected } = gatePairs([dirty]);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('pii_detected');
  });

  it('rejects a pair containing a secret-shaped token', () => {
    const dirty = { ...clean, source_id: 'lesson-3', output: 'key = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789" ' + 'x'.repeat(200) };
    const { kept, rejected } = gatePairs([dirty]);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('secret_detected');
  });

  it('dedupes identical content', () => {
    const { kept, rejected } = gatePairs([clean, { ...clean, source_id: 'lesson-4' }]);
    expect(kept).toHaveLength(1);
    expect(rejected.some((r: any) => r.reason.startsWith('duplicate'))).toBe(true);
  });
});
