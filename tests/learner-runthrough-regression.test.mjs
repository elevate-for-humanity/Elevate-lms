/*
 * Regression test for LEARNER_RUNTHROUGH_CHECK_FAILED issue.
 * This test ensures that the learner runthrough check passes
 * when the correct evidence is provided.
 */
import { assertManufacturingRunthroughEvidence } from '../lib/ultimate-course-builder/quality/manufacturing-runthrough';

// Mock the public manufacturing simulation
const mockSimulation = {
  id: 'mock-simulation-id',
  gradingKeyId: 'mock-grading-key-id',
  tasks: [
    { id: 'task1', critical: false },
    { id: 'task2', critical: true }
  ]
};

// Mock the evidence with all required fields set correctly
const mockEvidence = {
  manufacturingWorkflow: {
    version: 'staged-manufacturing-qa-v1',
    simulationId: 'mock-simulation-id',
    gradingKeyId: 'mock-grading-key-id',
    specHash: 'mock-spec-hash',
    taskCount: 2,
    deniedBefore: true,
    deniedCritical: true,
    submittedThroughUI: true,
    score: 100,
    criticalMisses: 0,
    persisted: true,
    completionObserved: true
  }
};

// Test case: Valid evidence should not throw
try {
  assertManufacturingRunthroughEvidence(mockSimulation, mockEvidence);
  console.log('✅ Regression test passed: Valid evidence does not throw');
} catch (error) {
  console.error('❌ Regression test failed: Valid evidence threw:', error.message);
  throw error;
}

// Test case: Invalid evidence should throw
const invalidEvidence = {
  manufacturingWorkflow: {
    version: 'staged-manufacturing-qa-v1',
    simulationId: 'mock-simulation-id',
    gradingKeyId: 'mock-grading-key-id',
    specHash: 'mock-spec-hash',
    taskCount: 2,
    deniedBefore: false, // Invalid: should be true
    deniedCritical: true,
    submittedThroughUI: true,
    score: 100,
    criticalMisses: 0,
    persisted: true,
    completionObserved: true
  }
};

try {
  assertManufacturingRunthroughEvidence(mockSimulation, invalidEvidence);
  console.error('❌ Regression test failed: Invalid evidence did not throw');
  throw new Error('Invalid evidence should have thrown');
} catch (error) {
  if (error.message === 'ULTIMATE_MANUFACTURING_BROWSER_EVIDENCE_REQUIRED') {
    console.log('✅ Regression test passed: Invalid evidence correctly threw');
  } else {
    console.error('❌ Regression test failed: Wrong error message:', error.message);
    throw error;
  }
}