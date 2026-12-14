'use client';

/** DOT recovery cylinder: body, shoulder, valve with handwheel, protective
 * cap and collar, refrigerant label band, and the tare-weight stamp the
 * scale readings are checked against. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Ring, pick,
  brass, dark, nickel, steel, type Vec,
} from './primitives';

const SCENE_ID = 'refrigerant-cylinder';

const PINS: Record<string, Vec> = {
  'cylinder-body': [-1.05, 1.9, 0.7],
  valve: [0.35, 3.85, 0.55],
  cap: [1.15, 3.3, 0.6],
  'label-band': [1.0, 2.3, 0.75],
  'tare-stamp': [-0.95, 0.85, 0.8],
  collar: [-0.55, 3.35, 0.6],
};

export default function RefrigerantCylinderScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D refrigerant cylinder" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={4.2} viewHeight={5.4}>
      {/* Floor pad */}
      <Box at={[0, 0.05, 0]} size={[2.6, 0.1, 2.0]} color={dark} />
      <group>
        {/* Body + foot ring + shoulder */}
        <Drum at={[0, 1.55, 0]} r={0.78} h={2.9} color={c('cylinder-body', '#7fa6b8')} />
        <Drum at={[0, 0.14, 0]} r={0.82} h={0.2} color={dark} />
        <mesh position={[0, 3.05, 0]} scale={[0.78, 0.42, 0.78]}>
          <sphereGeometry args={[1, 28, 14]} />
          <meshStandardMaterial color={c('cylinder-body', '#7fa6b8')} metalness={0.35} roughness={0.42} />
        </mesh>
        {/* Label band */}
        <Drum at={[0, 2.15, 0]} r={0.8} h={0.62} color={c('label-band', '#e8f1f5')} />
        <Box at={[0, 2.15, 0.79]} size={[0.7, 0.4, 0.02]} color={c('label-band', '#1887ea')} />
        {/* Tare stamp plate low on the body */}
        <Box at={[-0.45, 0.78, 0.64]} size={[0.44, 0.3, 0.04]} color={c('tare-stamp', nickel)} />
        {/* Neck collar */}
        <Drum at={[0, 3.32, 0]} r={0.3} h={0.22} color={c('collar', steel)} />
        <Ring at={[0, 3.44, 0]} r={0.3} tube={0.04} color={c('collar', dark)} />
        {/* Valve + handwheel */}
        <Drum at={[0, 3.56, 0]} r={0.09} h={0.3} color={c('valve', brass)} sides={6} />
        <Ring at={[0, 3.78, 0]} r={0.21} tube={0.04} color={c('valve', '#d7282c')} />
        <Drum at={[0.16, 3.5, 0]} r={0.06} h={0.18} rot={[0, 0, Math.PI / 2]} color={brass} sides={6} />
        {/* Protective cap, off and standing beside the cylinder */}
        <group position={[0.95, 0, 0.35]}>
          <Drum at={[0, 0.42, 0]} r={0.3} h={0.8} color={c('cap', '#576d80')} />
          <Drum at={[0, 0.85, 0]} r={0.26} h={0.08} color={dark} />
        </group>
      </group>
    </HvacSceneShell>
  );
}
