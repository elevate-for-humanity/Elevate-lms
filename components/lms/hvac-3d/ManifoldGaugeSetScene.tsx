'use client';

/** Bench manifold gauge set: two gauges on the manifold body, both hand
 * valves, the three charging hoses, and the handheld leak detector that
 * chapter 12 adds to the bench. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, Ring, pick,
  black, brass, dark, nickel, steel, face, type Vec,
} from './primitives';

const SCENE_ID = 'manifold-gauge-set';

const PINS: Record<string, Vec> = {
  'low-gauge': [-1.55, 3.6, 0.6],
  'high-gauge': [1.55, 3.6, 0.6],
  'manifold-body': [0, 2.75, 0.75],
  'low-valve': [-0.85, 2.15, 0.7],
  'high-valve': [0.85, 2.15, 0.7],
  'hose-low': [-1.7, 0.7, 0.9],
  'hose-high': [1.7, 0.7, 0.9],
  'hose-center': [0, 0.45, 1.0],
  'leak-detector': [2.6, 1.5, 0.8],
};

function Gauge({ x, id, color, active }: { x: number; id: string; color: string; active: string | null }) {
  const c = (base: string) => pick(active, id, base);
  return (
    <group position={[x, 3.15, 0]}>
      <Drum at={[0, 0, 0]} r={0.52} h={0.18} rot={face} color={c(color)} />
      <Drum at={[0, 0, 0.1]} r={0.44} h={0.03} rot={face} color={nickel} />
      <Pipe points={[[0, 0, 0.14], [0.26, 0.18, 0.14]]} r={0.028} color={black} />
      <Drum at={[0, 0, 0.13]} r={0.06} h={0.05} rot={face} color={brass} />
      <Ring at={[0, 0, 0.02]} r={0.52} tube={0.045} color={c(dark)} />
    </group>
  );
}

export default function ManifoldGaugeSetScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D manifold gauge set" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={6.6} viewHeight={5.2}>
      {/* Bench */}
      <Box at={[0, 0.1, 0.3]} size={[6.0, 0.2, 1.9]} color={dark} />
      {/* Hanging hook + manifold body */}
      <Pipe points={[[0, 4.35, -0.1], [0, 3.95, -0.05], [0, 3.7, 0]]} r={0.04} color={steel} />
      <Box at={[0, 2.62, 0]} size={[2.5, 0.42, 0.3]} color={c('manifold-body', brass)} round={0.05} />
      <Gauge x={-1.05} id="low-gauge" color="#1887ea" active={selected} />
      <Gauge x={1.05} id="high-gauge" color="#f35446" active={selected} />
      {/* Hand valves under the body */}
      {([-0.62, 0.62] as const).map((x, i) => (
        <group key={x} position={[x, 2.28, 0]}>
          <Drum at={[0, 0, 0]} r={0.1} h={0.22} color={steel} />
          <Ring at={[0, -0.16, 0]} r={0.19} tube={0.045}
            color={c(i ? 'high-valve' : 'low-valve', i ? '#f35446' : '#1887ea')} />
        </group>
      ))}
      {/* Charging hoses: low (blue), high (red), center (yellow) */}
      <Pipe r={0.055} color={c('hose-low', '#1887ea')}
        points={[[-0.95, 2.45, 0.1], [-1.5, 1.7, 0.35], [-1.45, 0.85, 0.55], [-1.05, 0.3, 0.75]]} />
      <Pipe r={0.055} color={c('hose-high', '#f35446')}
        points={[[0.95, 2.45, 0.1], [1.5, 1.7, 0.35], [1.45, 0.85, 0.55], [1.05, 0.3, 0.75]]} />
      <Pipe r={0.055} color={c('hose-center', '#f2bb2a')}
        points={[[0, 2.4, 0.12], [-0.15, 1.6, 0.45], [0.1, 0.8, 0.65], [0, 0.32, 0.85]]} />
      {[-1.05, 1.05, 0].map((x) => (
        <Drum key={x} at={[x, 0.3, 0.72]} r={0.075} h={0.16} rot={face} color={brass} sides={6} />
      ))}
      {/* Leak detector prop */}
      <group position={[2.3, 1.15, 0.55]} rotation={[0, -0.4, 0.15]}>
        <Box at={[0, 0, 0]} size={[0.3, 0.85, 0.18]} color={c('leak-detector', '#f2bb2a')} round={0.05} />
        <Box at={[0, 0.22, 0.1]} size={[0.2, 0.24, 0.02]} color={dark} />
        <Pipe points={[[0, 0.45, 0], [0.08, 0.75, 0.05], [0.22, 0.95, 0.08]]} r={0.03} color={black} />
        <Drum at={[0.24, 0.99, 0.08]} r={0.05} h={0.12} rot={face} color={steel} />
      </group>
    </HvacSceneShell>
  );
}
