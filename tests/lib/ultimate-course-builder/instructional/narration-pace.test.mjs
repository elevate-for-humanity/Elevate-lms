/*
 * Regression test for INSTRUCTIONAL_QUALITY_FAILED error in narration pace validation.
 * This test ensures that lessons with invalid narration pacing (e.g., scenes without proper
 * learner engagement) are correctly flagged and fail the quality gate.
 */
import { test } from 'node:test';
import { strict as assert } from 'assert';
import { validateNarrationPace } from '../../../lib/ultimate-course-builder/instructional/narration-pace.mjs';

test('validateNarrationPace should reject scenes with insufficient learner engagement', () => {
  const invalidScenes = [
    {
      title: 'Scene 1',
      narration: 'This scene does not actually work an example in its narration',
      visual: 'Visual description',
      recap: 'Recap text'
    },
    {
      title: 'Scene 2',
      narration: 'This scene does not ask the learner a question in its narration',
      visual: 'Another visual',
      recap: 'Another recap'
    }
  ];

  const result = validateNarrationPace(invalidScenes);

  assert.ok(result.findings, 'Should have findings');
  assert.equal(result.findings.length, 2, 'Should report two issues');
  assert.ok(result.findings.some(f => f.code === 'INSTRUCTIONAL_QUALITY_FAILED'), 'Should contain INSTRUCTIONAL_QUALITY_FAILED');
});

test('validateNarrationPace should accept valid scenes with proper learner engagement', () => {
  const validScenes = [
    {
      title: 'Scene 1',
      narration: 'This scene works through an example clearly.',
      visual: 'Visual description',
      recap: 'Recap text'
    },
    {
      title: 'Scene 2',
      narration: 'This scene asks the learner a question to check understanding.',
      visual: 'Another visual',
      recap: 'Another recap'
    }
  ];

  const result = validateNarrationPace(validScenes);

  assert.ok(!result.findings, 'Should have no findings for valid scenes');
});