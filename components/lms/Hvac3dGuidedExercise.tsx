'use client';

import { useCallback, useState } from 'react';
import GuidedSimulationShell from './GuidedSimulationShell';
import Hvac3dSceneRenderer from './Hvac3dSceneRenderer';
import Hvac3dTaskPlayer, { type Hvac3dPlayerState } from './Hvac3dTaskPlayer';
import type { GuidedSimStep } from '@/lib/lms/guided-simulation';

type Props = {
  courseId: string;
  lessonId: string;
  /** Tier-2 definition id resolved server-side by the lesson dispatch. */
  simulationId: string;
  /** Scene key from the Tier-2 definition (e.g. 'condenser-glb'). */
  sceneId: string;
};

/**
 * The Tier-2 HVAC 3D task player, mounted in the lesson flow and wrapped
 * in the guided-simulation framework: each task is demonstrated first
 * (narrated walkthrough; the activity is inert while it plays), then
 * guided with step-synced narration, and the player's own per-task
 * feedback is surfaced with its teaching explanation.
 *
 * The guide layer is presentational only — the player's existing save /
 * scoring semantics against /api/learner/hvac-simulations are untouched,
 * and nothing here writes lesson progress or completion state.
 */
export default function Hvac3dGuidedExercise({ courseId, lessonId, simulationId, sceneId }: Props) {
  const [playerState, setPlayerState] = useState<Hvac3dPlayerState | null>(null);
  const [highlightPartId, setHighlightPartId] = useState<string | null>(null);

  const handleStateChange = useCallback((state: Hvac3dPlayerState) => {
    setPlayerState(state);
  }, []);
  const handleDemoTargetChange = useCallback((targetId: string | null) => {
    setHighlightPartId(targetId);
  }, []);

  const task = playerState?.task ?? null;
  // The client view deliberately carries no answer keys, so the guide
  // step is built only from the task's own title/prompt/kind — the
  // demonstration teaches how the task is performed, never its answer.
  const step: GuidedSimStep | null = task
    ? { id: task.id, title: task.title, prompt: task.prompt, kind: task.kind }
    : null;

  return (
    <section id="hvac-3d-exercise" aria-label="HVAC hands-on 3D exercise with guide">
      <GuidedSimulationShell
        title={playerState?.title ?? 'Hands-on 3D practice'}
        step={step}
        stepNumber={playerState?.taskNumber ?? 1}
        stepCount={playerState?.taskCount ?? 1}
        finished={playerState?.finished ?? false}
        feedback={playerState?.feedback ?? null}
        onDemoTargetChange={handleDemoTargetChange}
      >
        <Hvac3dTaskPlayer
          courseId={courseId}
          lessonId={lessonId}
          simulationId={simulationId}
          onStateChange={handleStateChange}
          renderScene={(sceneProps) => (
            <Hvac3dSceneRenderer
              {...sceneProps}
              sceneId={sceneId}
              highlightPartId={highlightPartId}
            />
          )}
        />
      </GuidedSimulationShell>
    </section>
  );
}
