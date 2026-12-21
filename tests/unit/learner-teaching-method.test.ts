import { describe, expect, it } from 'vitest';
import {
  TEACHING_METHOD_INSTRUCTIONS,
  LEARNER_INTEGRITY_INSTRUCTIONS,
  buildLearnerSystemPrompt,
} from '@/lib/ai-instructor/learner-conversation';

describe('TEACHING_METHOD_INSTRUCTIONS — shared teaching method', () => {
  it('teaches by method: plain language first, then the real task', () => {
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/plain language/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/real task/i);
  });

  it('requires a concrete worked example for procedures and calculations', () => {
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/worked|work through one concrete example/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/step by step/i);
  });

  it('checks understanding with questions instead of only lecturing', () => {
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/ask questions/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/check understanding/i);
  });

  it('walks a stuck or wrong learner through smaller steps', () => {
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/stuck/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/correct them clearly/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/explain why/i);
    expect(TEACHING_METHOD_INSTRUCTIONS).toMatch(/smaller steps/i);
  });

  it('stays concise (roughly 120–160 words)', () => {
    const words = TEACHING_METHOD_INSTRUCTIONS.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(100);
    expect(words).toBeLessThanOrEqual(180);
  });
});

describe('buildLearnerSystemPrompt — engine prompt composition', () => {
  const prompt = buildLearnerSystemPrompt('Course context: Unit 1, fractions.');

  it('includes the shared teaching-method block', () => {
    expect(prompt).toContain(TEACHING_METHOD_INSTRUCTIONS);
  });

  it('still includes the assessment-integrity lines', () => {
    expect(prompt).toContain(LEARNER_INTEGRITY_INSTRUCTIONS);
    expect(prompt).toMatch(/never certify progress or reveal answer keys/i);
    expect(prompt).toMatch(/preserve assessment integrity/i);
  });

  it('includes the surface teaching context after the shared blocks', () => {
    expect(prompt).toContain('Course context: Unit 1, fractions.');
    expect(prompt.indexOf(TEACHING_METHOD_INSTRUCTIONS)).toBeLessThan(
      prompt.indexOf('Course context: Unit 1, fractions.'),
    );
  });
});
