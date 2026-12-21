import { describe, expect, it } from 'vitest';
import { resolveHvac3dLessonMount } from '@/lib/lms/hvac-3d-lesson-dispatch';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import { HVAC_3D_CONDENSER_EXAMPLE } from '@/lib/lms/hvac-3d-task-examples';

describe('Tier-2 3D lesson dispatch', () => {
  it('selects the 3D task player for the Chapter 2 condenser lesson', () => {
    const mount = resolveHvac3dLessonMount(HVAC_COURSE_ID, HVAC_3D_CONDENSER_EXAMPLE.lessonId);
    expect(mount).toEqual({
      simulationId: 'hvac-3d:chapter-02:v1',
      sceneId: 'condenser-glb',
      chapter: 2,
    });
  });

  it('returns null for HVAC chapters without a task definition (graceful fallback)', () => {
    // Chapter 1 lesson id, from the 3D scene manifest — no Tier-2 tasks exist for it.
    expect(resolveHvac3dLessonMount(HVAC_COURSE_ID, 'f1d32b7f-7cd4-44c4-9858-6b756ef21b89')).toBeNull();
    expect(resolveHvac3dLessonMount(HVAC_COURSE_ID, 'no-such-lesson')).toBeNull();
  });

  it('returns null outside the HVAC course even for the condenser lesson id', () => {
    expect(
      resolveHvac3dLessonMount('some-other-course', HVAC_3D_CONDENSER_EXAMPLE.lessonId),
    ).toBeNull();
  });
});
