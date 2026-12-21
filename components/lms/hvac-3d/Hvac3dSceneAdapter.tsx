'use client';

/**
 * Adapter from the Tier-2 player's scene contract (Hvac3dSceneRenderProps,
 * lib/lms/hvac-3d-task-types.ts) to the scene library's contract
 * (HvacSceneProps, ./HvacSceneShell).
 *
 * The mapping is deliberately thin and total:
 * - selectedPartId -> selected, onSelectPart -> onSelect (selection only);
 * - onPartInteract is forwarded separately, and the scene shell invokes it
 *   alongside onSelect on a pin click, so one pin click both selects the
 *   part and answers an identify-part task — never two interactions;
 * - identifiedPartIds pass through (pins render emerald once identified);
 * - attachments become attachedPartIds (the target part's pin renders
 *   violet with a badge dot, e.g. the gauge set hanging on the valves);
 * - partStates and disabled pass through untouched.
 *
 * Renderers are keyed by the manifest scene ids (lib/lms/hvac-3d-scene-
 * manifest.ts) so a lesson page can hand Hvac3dTaskPlayer a renderScene
 * straight from the chapter's scene set. The GLB condenser viewer
 * ('condenser-glb') is not in this map: it predates the library contract
 * and keeps its own hotspot/inspect interface.
 */

import type { ComponentType, ReactNode } from 'react';
import type { Hvac3dSceneRenderProps } from '@/lib/lms/hvac-3d-task-types';
import type { HvacSceneProps } from './HvacSceneShell';
import HvacEquipmentScene from '@/components/lms/HvacEquipmentScene';
import AirHandlerScene from './AirHandlerScene';
import ElectricalBenchScene from './ElectricalBenchScene';
import ManifoldGaugeSetScene from './ManifoldGaugeSetScene';
import RecoveryMachineScene from './RecoveryMachineScene';
import VacuumPumpScene from './VacuumPumpScene';
import RefrigerantCylinderScene from './RefrigerantCylinderScene';
import TxvCutawayScene from './TxvCutawayScene';
import CompressorCutawayScene from './CompressorCutawayScene';
import SmallApplianceScene from './SmallApplianceScene';
import LowPressureChillerScene from './LowPressureChillerScene';
import DuctRunScene from './DuctRunScene';
import LineSetBenchScene from './LineSetBenchScene';
import JobSiteSafetyScene from './JobSiteSafetyScene';
import AedScene from './AedScene';

/** The exact prop mapping the player contract makes into the scene contract. */
export function toHvacSceneProps(props: Hvac3dSceneRenderProps): HvacSceneProps {
  return {
    selected: props.selectedPartId,
    onSelect: (partId) => props.onSelectPart(partId),
    onPartInteract: (partId) => props.onPartInteract(partId),
    identifiedPartIds: props.identifiedPartIds,
    attachedPartIds: Object.keys(props.attachments),
    partStates: props.partStates,
    disabled: props.disabled,
  };
}

/** Wrap any library scene component as a Hvac3dTaskPlayer renderScene. */
export function adaptHvacScene(Scene: ComponentType<HvacSceneProps>) {
  return function Hvac3dSceneRenderer(props: Hvac3dSceneRenderProps) {
    return <Scene {...toHvacSceneProps(props)} />;
  };
}

/** Wrap one of the existing HvacEquipmentScene systems the same way. */
export function adaptHvacEquipmentScene(system: 'split' | 'furnace' | 'heatPump') {
  return function Hvac3dEquipmentRenderer(props: Hvac3dSceneRenderProps) {
    const scene = toHvacSceneProps(props);
    return (
      <HvacEquipmentScene
        system={system}
        selected={scene.selected}
        onSelect={scene.onSelect}
        onPartInteract={scene.onPartInteract}
        identifiedPartIds={scene.identifiedPartIds}
        attachedPartIds={scene.attachedPartIds}
        disabled={scene.disabled}
      />
    );
  };
}

export type Hvac3dSceneRenderer = (props: Hvac3dSceneRenderProps) => ReactNode;

/** Manifest scene id -> player-ready renderer for every code-built scene. */
export const HVAC_3D_SCENE_RENDERERS: Record<string, Hvac3dSceneRenderer> = {
  split: adaptHvacEquipmentScene('split'),
  heatPump: adaptHvacEquipmentScene('heatPump'),
  furnace: adaptHvacEquipmentScene('furnace'),
  'air-handler': adaptHvacScene(AirHandlerScene),
  'electrical-bench': adaptHvacScene(ElectricalBenchScene),
  'manifold-gauge-set': adaptHvacScene(ManifoldGaugeSetScene),
  'recovery-machine': adaptHvacScene(RecoveryMachineScene),
  'vacuum-pump': adaptHvacScene(VacuumPumpScene),
  'refrigerant-cylinder': adaptHvacScene(RefrigerantCylinderScene),
  'txv-cutaway': adaptHvacScene(TxvCutawayScene),
  'compressor-cutaway': adaptHvacScene(CompressorCutawayScene),
  'small-appliance': adaptHvacScene(SmallApplianceScene),
  'low-pressure-chiller': adaptHvacScene(LowPressureChillerScene),
  'duct-run': adaptHvacScene(DuctRunScene),
  'line-set-bench': adaptHvacScene(LineSetBenchScene),
  'job-site-safety': adaptHvacScene(JobSiteSafetyScene),
  aed: adaptHvacScene(AedScene),
};

/** renderScene for Hvac3dTaskPlayer, resolved by manifest scene id. */
export function renderHvac3dScene(sceneId: string, props: Hvac3dSceneRenderProps): ReactNode {
  const renderer = Object.prototype.hasOwnProperty.call(HVAC_3D_SCENE_RENDERERS, sceneId)
    ? HVAC_3D_SCENE_RENDERERS[sceneId]
    : undefined;
  return renderer ? renderer(props) : null;
}

/** Client entry point used by the actual guided lesson renderer. */
export function HvacLibraryScene({
  sceneId,
  ...props
}: Hvac3dSceneRenderProps & { sceneId: string }) {
  return renderHvac3dScene(sceneId, props);
}
