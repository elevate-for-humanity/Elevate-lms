import { UltimatePersistencePort } from '../core/ports';
import { createMock } from 'ts-mockito';
import { UltimateBuildStep, UltimateInstructionalFinding } from '../core/types';

describe('UltimatePersistencePort', () => {
  let mockPersistencePort: Mock<UltimatePersistencePort>;

  beforeEach(() => {
    mockPersistencePort = createMock<UltimatePersistencePort>();
  });

  it('should record a step with success state', async () => {
    const lessonBuildId = 'lesson-build-id-123';
    const step: UltimateBuildStep = { id: 'step-id-123', type: 'instruction' };
    mockPersistencePort.recordStep.mockResolvedValue();

    await expect(mockPersistencePort.recordStep({ lessonBuildId, step, state: 'passed' })).resolves.not.toThrow();
  });

  it('should record a step with failure state', async () => {
    const lessonBuildId = 'lesson-build-id-123';
    const step: UltimateBuildStep = { id: 'step-id-123', type: 'instruction' };
    mockPersistencePort.recordStep.mockRejectedValue(new Error('Step failed'));

    await expect(mockPersistencePort.recordStep({ lessonBuildId, step, state: 'failed' })).rejects.toThrow('Step failed');
  });
});