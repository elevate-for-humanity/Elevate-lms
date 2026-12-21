'use client';

import dynamic from 'next/dynamic';
import { Component, type ReactNode } from 'react';
import { HVAC_3D_SCENES } from '@/lib/lms/hvac-3d-scene-manifest';
import { hvacLessonSimulations } from '@/lib/lms/hvac-simulations';
import type { Hvac3dSceneRenderProps } from '@/lib/lms/hvac-3d-task-types';

const HVACSimulation = dynamic(() => import('@/components/lms/HVACSimulation'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[370px] items-center justify-center rounded-2xl border bg-slate-100 text-base text-slate-700">
      Loading the 3D equipment scene…
    </div>
  ),
});

const LibraryScene = dynamic(
  () => import('./hvac-3d/Hvac3dSceneAdapter').then((module) => module.HvacLibraryScene),
  {
    ssr: false,
    loading: () => <p role="status">Loading the 3D equipment scene…</p>,
  },
);

class SceneBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export type Hvac3dSceneRendererProps = Hvac3dSceneRenderProps & {
  /** Scene key from the Tier-2 definition (e.g. 'condenser-glb'). */
  sceneId: string;
  /** Part the guided demonstration is currently highlighting, if any. */
  highlightPartId?: string | null;
};

/**
 * Scene renderer for Hvac3dTaskPlayer.
 *
 * 'condenser-glb' renders the existing GLB condenser viewer
 * (components/lms/HVACSimulation.tsx) with the named hotspots from
 * lib/lms/hvac-simulations.ts ('hvac-module-1'); part taps route through
 * the player's onPartInteract, and the viewer's own completion callback
 * is deliberately NOT wired — the player owns task state and saving.
 * Parts without a GLB hotspot (e.g. the wall disconnect) stay reachable
 * through the part list the player renders beside the scene.
 *
 * Registered code-built scenes use the same scene adapter as the task engine.
 * Unknown scenes and rendering failures degrade to an accessible part-list scene: every
 * named part is a button wired to the same callbacks, so a lesson never
 * mounts a broken or empty 3D canvas.
 */
export default function Hvac3dSceneRenderer({
  sceneId,
  highlightPartId,
  ...sceneProps
}: Hvac3dSceneRendererProps) {
  const { parts, identifiedPartIds, selectedPartId, disabled, onPartInteract, onSelectPart } =
    sceneProps;
  const highlightPart = highlightPartId
    ? (parts.find((part) => part.id === highlightPartId) ?? null)
    : null;

  const banner = highlightPart ? (
    <p
      role="status"
      className="mb-3 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-base font-semibold text-orange-950"
    >
      Demonstration target: {highlightPart.label}
      {highlightPart.description ? (
        <span className="mt-1 block text-sm font-normal leading-relaxed">
          {highlightPart.description}
        </span>
      ) : null}
    </p>
  ) : null;

  const fallback = (
    <div>
      <p role="status" className="mb-3 text-sm text-slate-700">
        Use the equipment parts below to continue this exercise.
      </p>
      <div
        role="group"
        aria-label="Equipment scene parts"
        className="grid gap-2 rounded-2xl border border-slate-200 bg-slate-900 p-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]"
      >
        {parts.map((part) => {
          const identified = identifiedPartIds.includes(part.id);
          const highlighted = highlightPartId === part.id;
          return (
            <button
              key={part.id}
              type="button"
              disabled={disabled}
              aria-pressed={selectedPartId === part.id}
              onClick={() => {
                if (!disabled) {
                  onSelectPart(part.id);
                  onPartInteract(part.id);
                }
              }}
              onFocus={() => onSelectPart(part.id)}
              className={`min-h-11 rounded-md px-3 py-2 text-left text-sm ${
                identified
                  ? 'bg-emerald-50 text-emerald-900'
                  : highlighted
                    ? 'bg-orange-100 text-slate-900 ring-4 ring-orange-400'
                    : selectedPartId === part.id
                      ? 'bg-orange-50 text-slate-900 ring-2 ring-orange-500'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200'
              }`}
            >
              <span aria-hidden="true">{identified ? '✓ ' : '• '}</span>
              {part.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (sceneId === 'condenser-glb') {
    const condenser = hvacLessonSimulations['hvac-module-1'];
    const partIds = new Set(parts.map((part) => part.id));
    const hotspots = condenser.hotspots.filter((hotspot) => partIds.has(hotspot.id));
    return (
      <div>
        {banner}
        <div
          className={
            highlightPartId ? 'rounded-2xl ring-4 ring-orange-400 ring-offset-2' : undefined
          }
        >
          <SceneBoundary key={sceneId} fallback={fallback}>
            <HVACSimulation
              modelPath={condenser.modelPath}
              title=""
              hotspots={[...hotspots]}
              onInspect={(hotspotId) => {
                if (disabled) return false;
                onPartInteract(hotspotId);
                return true;
              }}
            />
          </SceneBoundary>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Parts without a marker on the model — such as the wall disconnect — are selected from the
          part list beside the scene.
        </p>
      </div>
    );
  }

  if (Object.prototype.hasOwnProperty.call(HVAC_3D_SCENES, sceneId)) {
    return (
      <div>
        {banner}
        <SceneBoundary key={sceneId} fallback={fallback}>
          <LibraryScene
            {...sceneProps}
            selectedPartId={highlightPartId ?? sceneProps.selectedPartId}
            sceneId={sceneId}
          />
        </SceneBoundary>
      </div>
    );
  }
  return (
    <div>
      {banner}
      {fallback}
    </div>
  );
}
