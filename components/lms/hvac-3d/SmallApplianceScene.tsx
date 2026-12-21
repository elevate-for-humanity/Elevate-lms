'use client';

/** Hermetic small appliance (refrigerator) from the back: hermetic
 * compressor, wire-and-tube condenser, capillary tube, evaporator plate,
 * filter-drier, and the piercing access valve used for recovery. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, marks, pick,
  black, brass, copper, dark, nickel, steel, type Vec,
} from './primitives';

const SCENE_ID = 'small-appliance';

const PINS: Record<string, Vec> = {
  'hermetic-compressor': [-1.15, 0.75, 0.9],
  'condenser-coil': [1.15, 2.9, 0.6],
  'capillary-tube': [-1.35, 2.2, 0.7],
  evaporator: [0.9, 3.85, 0.8],
  'filter-drier': [-1.3, 1.55, 0.8],
  'access-valve': [0.35, 0.45, 1.0],
};

export default function SmallApplianceScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D small appliance, back view" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={4.6} viewHeight={5.6}>
      {/* Cabinet shell, back panel removed */}
      <Box at={[0, 2.15, -0.55]} size={[2.1, 4.3, 0.1]} color={dark} />
      {[-1.0, 1.0].map((x) => (
        <Box key={x} at={[x, 2.15, 0]} size={[0.1, 4.3, 1.2]} color={steel} />
      ))}
      <Box at={[0, 4.32, 0]} size={[2.1, 0.1, 1.25]} color={steel} />
      <Box at={[0, 0.35, 0]} size={[2.1, 0.7, 1.2]} color="#475a68" />
      {/* Evaporator plate high in the cabinet */}
      <Box at={[0, 3.72, 0.18]} size={[1.6, 0.85, 0.08]} color={c('evaporator', nickel)} />
      {marks(4).map((i) => (
        <Pipe key={i} r={0.03} color={c('evaporator', copper)}
          points={[[-0.72, 3.45 + i * 0.19, 0.24], [0.72, 3.45 + i * 0.19, 0.24]]} />
      ))}
      {/* Condenser: serpentine wire-and-tube grid on the back */}
      {marks(6).map((i) => (
        <Pipe key={i} r={0.035} color={c('condenser-coil', black)}
          points={[[-0.85, 1.6 + i * 0.24, -0.42], [0.85, 1.6 + i * 0.24, -0.42]]} />
      ))}
      {[-0.85, 0.85].map((x) => (
        <Pipe key={x} r={0.035} color={c('condenser-coil', black)}
          points={[[x, 1.55, -0.42], [x, 2.95, -0.42]]} />
      ))}
      {/* Hermetic compressor on its mounts */}
      <group position={[-0.45, 0.7, 0.1]}>
        <Drum at={[0, 0, 0]} r={0.4} h={0.62} color={c('hermetic-compressor', black)} />
        <mesh position={[0, 0.34, 0]} scale={[0.4, 0.22, 0.4]}>
          <sphereGeometry args={[1, 24, 10]} />
          <meshStandardMaterial color={c('hermetic-compressor', black)} metalness={0.3} roughness={0.45} />
        </mesh>
        {[-0.14, 0.14].map((x) => (
          <Drum key={x} at={[x, 0.5, 0.1]} r={0.04} h={0.1} color={brass} sides={6} />
        ))}
      </group>
      {/* Filter-drier in the liquid line */}
      <Drum at={[-0.95, 1.35, 0.05]} r={0.09} h={0.42} color={c('filter-drier', copper)} />
      {/* Capillary tube coiled down from the drier */}
      <Pipe r={0.016} color={c('capillary-tube', copper)}
        points={[[-0.95, 1.6, 0.05], [-1.1, 2.0, 0.1], [-0.85, 2.3, 0.12], [-1.08, 2.62, 0.1], [-0.8, 2.95, 0.12], [-0.55, 3.3, 0.16]]} />
      {/* Suction line back to the compressor */}
      <Pipe r={0.05} color={steel}
        points={[[0.3, 3.35, 0.1], [0.55, 2.2, 0.05], [0.35, 1.2, 0.08], [-0.1, 0.95, 0.1]]} />
      {/* Piercing access valve on the process tube */}
      <group position={[0.28, 0.62, 0.35]}>
        <Drum at={[0, 0, 0]} r={0.07} h={0.3} rot={[Math.PI / 2, 0, 0]} color={steel} />
        <Box at={[0, 0.1, 0.12]} size={[0.24, 0.18, 0.16]} color={c('access-valve', brass)} />
        <Drum at={[0, 0.1, 0.26]} r={0.05} h={0.1} rot={[Math.PI / 2, 0, 0]} color={c('access-valve', '#d7282c')} sides={6} />
      </group>
    </HvacSceneShell>
  );
}
