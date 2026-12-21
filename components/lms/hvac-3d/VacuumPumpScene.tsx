'use client';

/** Two-stage vacuum pump with its micron gauge: pump body, oil sight glass,
 * inlet port, gas ballast, exhaust, carry handle. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, pick,
  black, brass, dark, nickel, steel, face, side, type Vec,
} from './primitives';

const SCENE_ID = 'vacuum-pump';

const PINS: Record<string, Vec> = {
  'pump-body': [-0.9, 1.5, 0.8],
  'oil-sight-glass': [-1.55, 0.95, 0.85],
  'inlet-port': [-0.35, 2.5, 0.6],
  'gas-ballast': [0.35, 2.35, 0.6],
  exhaust: [1.05, 2.1, 0.6],
  handle: [0.1, 3.05, 0.5],
  'micron-gauge': [1.75, 1.15, 0.9],
};

export default function VacuumPumpScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D vacuum pump" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={5.4} viewHeight={4.6}>
      {/* Bench */}
      <Box at={[0, 0.08, 0.2]} size={[4.8, 0.16, 1.8]} color={dark} />
      <group position={[-0.25, 0.16, 0]}>
        {/* Base + body */}
        <Box at={[0, 0.14, 0]} size={[2.3, 0.28, 1.05]} color={black} />
        <Box at={[-0.35, 0.78, 0]} size={[1.5, 1.05, 0.95]} color={c('pump-body', '#8a2f2b')} round={0.06} />
        <Drum at={[0.62, 0.78, 0]} r={0.47} h={0.6} rot={side} color={c('pump-body', steel)} />
        <Drum at={[0.95, 0.78, 0]} r={0.34} h={0.14} rot={side} color={dark} />
        {/* Oil sight glass on the front face */}
        <Drum at={[-0.85, 0.62, 0.5]} r={0.16} h={0.06} rot={face} color={c('oil-sight-glass', brass)} />
        <Drum at={[-0.85, 0.62, 0.54]} r={0.11} h={0.03} rot={face} color="#c98a2d" />
        {/* Inlet port + gas ballast on top */}
        <Drum at={[-0.45, 1.48, 0]} r={0.11} h={0.34} color={c('inlet-port', brass)} sides={6} />
        <Drum at={[-0.45, 1.7, 0]} r={0.14} h={0.1} color={brass} sides={8} />
        <Drum at={[0.28, 1.44, 0]} r={0.09} h={0.24} color={c('gas-ballast', black)} />
        <Drum at={[0.28, 1.6, 0]} r={0.13} h={0.08} color={dark} />
        {/* Exhaust muffler */}
        <Drum at={[0.85, 1.35, -0.1]} r={0.16} h={0.5} color={c('exhaust', steel)} />
        <Drum at={[0.85, 1.64, -0.1]} r={0.19} h={0.08} color={dark} />
        {/* Carry handle */}
        <Pipe r={0.05} color={c('handle', black)}
          points={[[-0.85, 1.32, 0], [-0.8, 1.95, 0], [-0.1, 2.12, 0], [0.55, 1.95, 0], [0.6, 1.4, 0]]} />
      </group>
      {/* Micron gauge on its hose */}
      <Pipe r={0.035} color={black}
        points={[[-0.62, 1.55, 0.25], [0.3, 1.35, 0.6], [1.05, 1.05, 0.62]]} />
      <group position={[1.45, 0.85, 0.55]} rotation={[-0.35, 0.3, 0]}>
        <Box at={[0, 0, 0]} size={[0.62, 0.5, 0.16]} color={c('micron-gauge', black)} round={0.04} />
        <Box at={[0, 0.03, 0.09]} size={[0.44, 0.28, 0.02]} color={nickel} />
        <Drum at={[0, -0.32, 0]} r={0.05} h={0.14} color={brass} sides={6} />
      </group>
    </HvacSceneShell>
  );
}
