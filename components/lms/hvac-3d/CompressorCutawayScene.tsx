'use client';

/** Scroll compressor, sectioned: shell opened at the front so the fixed and
 * orbiting scrolls, motor, oil sump and terminals show; suction and
 * discharge ports on the shell. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, Pipe, marks, pick,
  black, brass, copper, dark, nickel, steel, face, side, type Vec,
} from './primitives';

const SCENE_ID = 'compressor-cutaway';

const PINS: Record<string, Vec> = {
  shell: [-1.15, 2.6, 0.7],
  'scroll-fixed': [-0.55, 3.55, 0.75],
  'scroll-orbiting': [0.6, 3.15, 0.8],
  motor: [0.95, 1.9, 0.75],
  terminals: [0.45, 4.15, 0.6],
  'oil-sump': [-0.95, 0.55, 0.85],
  'suction-port': [-1.5, 1.6, 0.6],
  'discharge-port': [0.9, 3.9, 0.55],
};

/** Flat Archimedean spiral as a tube path, for the scroll wraps. */
function spiral(center: Vec, turns: number, rMax: number, r: number, color: string) {
  const pts: Vec[] = [];
  const steps = 90;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * turns * Math.PI * 2;
    const rad = (i / steps) * rMax;
    pts.push([center[0] + Math.cos(t) * rad, center[1], center[2] + Math.sin(t) * rad]);
  }
  return <Pipe points={pts} r={r} color={color} />;
}

export default function CompressorCutawayScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D scroll compressor cutaway" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={4.8} viewHeight={5.4}>
      <Box at={[0, 0.06, 0]} size={[3.2, 0.12, 2.2]} color={dark} />
      {/* Shell: back and sides remain, front opened */}
      <Drum at={[0, 2.0, -0.28]} r={0.98} h={3.7} color={c('shell', black)} />
      <mesh position={[0, 3.9, -0.28]} scale={[0.98, 0.5, 0.98]}>
        <sphereGeometry args={[1, 28, 12]} />
        <meshStandardMaterial color={c('shell', black)} metalness={0.3} roughness={0.45} />
      </mesh>
      {[-0.92, 0.92].map((x) => (
        <Box key={x} at={[x, 2.0, 0.1]} size={[0.12, 3.6, 0.8]} color={c('shell', '#1d3048')} />
      ))}
      {/* Fixed scroll (upper plate) + orbiting scroll below it */}
      <group position={[0, 3.28, 0]}>
        <Drum at={[0, 0.22, 0]} r={0.62} h={0.1} color={steel} />
        {spiral([0, 0.12, 0], 2.2, 0.5, 0.055, c('scroll-fixed', nickel))}
      </group>
      <group position={[0.07, 2.92, 0.05]}>
        <Drum at={[0, -0.14, 0]} r={0.62} h={0.1} color={dark} />
        {spiral([0, 0, 0], 2.2, 0.5, 0.055, c('scroll-orbiting', copper))}
      </group>
      {/* Motor: stator ring + winding bank + rotor */}
      <group position={[0, 1.78, 0]}>
        <Drum at={[0, 0, 0]} r={0.66} h={1.05} color={c('motor', '#245cd6')} />
        <Bank size={[0.09, 0.95, 0.09]} color={c('motor', copper)}
          transforms={marks(12).map((i) => {
            const a = (i * Math.PI) / 6;
            return [[Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55], [0, 0, 0]];
          })} />
        <Drum at={[0, 0, 0]} r={0.3} h={1.2} color={steel} />
        <Drum at={[0, 0.95, 0]} r={0.09} h={0.85} color={nickel} />
      </group>
      {/* Oil sump pool at the shell floor */}
      <Drum at={[0, 0.42, 0]} r={0.8} h={0.22} color={c('oil-sump', '#c98a2d')} />
      {/* Terminals on the dome */}
      <group position={[0.3, 4.28, -0.1]}>
        {[-0.22, 0, 0.22].map((x) => (
          <Drum key={x} at={[x, 0, 0]} r={0.055} h={0.18} color={c('terminals', brass)} sides={6} />
        ))}
        <Box at={[0, -0.08, 0]} size={[0.62, 0.08, 0.3]} color={black} />
      </group>
      {/* Suction (large, low) and discharge (small, high) ports */}
      <Pipe r={0.13} color={c('suction-port', copper)}
        points={[[-0.95, 1.35, 0.1], [-1.35, 1.35, 0.3], [-1.6, 1.5, 0.4]]} />
      <Pipe r={0.08} color={c('discharge-port', copper)}
        points={[[0.55, 3.95, -0.2], [0.95, 4.15, -0.05], [1.2, 4.3, 0.05]]} />
      <Drum at={[-1.62, 1.52, 0.42]} r={0.16} h={0.12} rot={face} color={brass} sides={6} />
    </HvacSceneShell>
  );
}
