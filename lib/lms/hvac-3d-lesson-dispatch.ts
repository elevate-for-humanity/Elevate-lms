import 'server-only';

/**
 * Lesson-layer dispatch for Tier-2 (interactive 3D) HVAC task exercises.
 *
 * Server-only: Tier-2 definitions live in the server engine module
 * (answer keys never ship to the client), so the lesson page resolves the
 * mount here and passes only the public ids (definition id + scene id)
 * down to the client player.
 *
 * Returns null for every lesson without a Tier-2 task definition — the
 * lesson page renders nothing extra and no player is mounted, so chapters
 * without task definitions degrade gracefully by construction.
 */

import { getHvac3dTaskDefinition } from '@/lib/lms/hvac-3d-task-engine';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';

export interface Hvac3dLessonMount {
  /** Tier-2 definition id, sent to the simulations API as simulationId. */
  simulationId: string;
  /** Scene key the client renderer switches on (e.g. 'condenser-glb'). */
  sceneId: string;
  chapter: number;
}

export function resolveHvac3dLessonMount(
  courseId: string,
  lessonId: string,
): Hvac3dLessonMount | null {
  if (courseId !== HVAC_COURSE_ID) return null;
  const definition = getHvac3dTaskDefinition(lessonId);
  if (!definition) return null;
  return {
    simulationId: definition.id,
    sceneId: definition.scene.id,
    chapter: definition.chapter,
  };
}
