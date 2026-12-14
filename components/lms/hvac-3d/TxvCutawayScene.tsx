'use client';

/** Thermostatic expansion valve, cut away and enlarged: diaphragm under the
 * power cap, push pins, inlet screen, and the sensing bulb on its capillary;
 * the fixed-orifice piston alternative sits beside it. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, pick,
  brass, copper, dark, nickel, steel, face, type Vec,
} from './primitives';

const SCENE_ID = 'txv-cutaway';

const PINS: Record<string, Vec> = {
  'txv-body': [-0.9, 1.9, 0.8],
  diaphragm: [0.15, 3.3, 0.7],
  'push-pins': [0.75, 2.35, 0.8],
  'sensing-bulb': [2.2, 2.9, 0.6],
  'equalizer-line': [-1.9, 1.15, 0.7],
  screen: [-0.85, 0.95, 0.85],
  piston: [1.95, 0.95, 0.8],
};

export default function TxvCutawayScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D TXV cutaway" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={6.2} viewHeight={4.8}>
      {/* Mounting plate */}
      <Box at={[0.2, 0.12, 0]} size={[5.4, 0.24, 1.7]} color={dark} />
      {/* Valve body, front quarter removed */}
      <group position={[-0.5, 0.24, 0]}>
        <Box at={[0, 1.05, -0.18]} size={[1.15, 2.1, 0.55]} color={c('txv-body', brass)} />
        <Box at={[-0.3, 1.05, 0.28]} size={[0.55, 1.9, 0.12]} color={c('txv-body', '#c98a2d')} />
        {/* Diaphragm chamber + power cap dome */}
        <Drum at={[0, 2.32, 0]} r={0.52} h={0.16} color={c('diaphragm', nickel)} />
        <mesh position={[0, 2.48, 0]} scale={[0.52, 0.3, 0.52]}>
          <sphereGeometry args={[1, 24, 12]} />
          <meshStandardMaterial color={c('diaphragm', steel)} metalness={0.35} roughness={0.4} />
        </mesh>
        {/* Push pins from diaphragm to the pin carrier */}
        {[-0.16, 0.16].map((x) => (
          <Drum key={x} at={[x, 1.75, 0.1]} r={0.045} h={0.85} color={c('push-pins', steel)} />
        ))}
        <Box at={[0, 1.28, 0.1]} size={[0.5, 0.14, 0.3]} color={dark} />
        {/* Inlet screen at the bottom inlet */}
        <Drum at={[0, 0.32, 0.1]} r={0.2} h={0.42} color={c('screen', '#62dcee')} />
        <Pipe points={[[0, 0.05, 0.1], [0, -0.02, 0.1]]} r={0.13} color={copper} />
        {/* Outlet to the right */}
        <Pipe points={[[0.58, 0.85, 0], [1.15, 0.85, 0], [1.6, 0.85, 0.1]]} r={0.14} color={copper} />
      </group>
      {/* External equalizer line looping to the outlet */}
      <Pipe r={0.035} color={c('equalizer-line', copper)}
        points={[[-1.35, 0.9, 0.35], [-1.75, 1.3, 0.45], [-1.7, 2.0, 0.4], [-1.1, 2.2, 0.3], [-0.45, 1.9, 0.35], [0.6, 1.15, 0.3], [1.05, 0.95, 0.25]]} />
      {/* Sensing bulb strapped to a suction line, capillary back to the cap */}
      <Pipe points={[[1.55, 2.6, 0], [2.9, 2.6, 0]]} r={0.17} color={steel} />
      <Drum at={[2.2, 2.62, 0.19]} r={0.13} h={0.72} rot={[0, 0, Math.PI / 2]} color={c('sensing-bulb', copper)} />
      <Pipe r={0.022} color={copper}
        points={[[1.95, 2.72, 0.2], [1.3, 3.05, 0.25], [0.4, 3.15, 0.15], [-0.35, 2.95, 0.1]]} />
      {/* Fixed-orifice piston alternative, in its own short housing */}
      <group position={[1.95, 0.24, 0.15]}>
        <Drum at={[0, 0.55, 0]} r={0.3} h={1.1} rot={[Math.PI / 2, 0, 0]} color={steel} />
        <Drum at={[0, 0.55, 0]} r={0.13} h={0.34} rot={[Math.PI / 2, 0, 0]} color={c('piston', brass)} />
        <Drum at={[0, 0.55, 0.3]} r={0.05} h={0.1} rot={face} color={dark} />
      </group>
    </HvacSceneShell>
  );
}
