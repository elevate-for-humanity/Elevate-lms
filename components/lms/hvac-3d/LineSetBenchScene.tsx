'use client';

/** Line-set bench: insulated suction line and bare liquid line with a
 * finished brazed joint, the nitrogen cylinder and regulator used for the
 * purge, the torch, and a cut piece of insulation. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, Ring, pick,
  black, brass, copper, dark, nickel, steel, face, type Vec,
} from './primitives';

const SCENE_ID = 'line-set-bench';

const PINS: Record<string, Vec> = {
  'suction-line': [-1.6, 2.6, 0.9],
  'liquid-line': [-1.6, 1.95, 0.95],
  'brazed-joint': [0.35, 2.5, 0.95],
  'nitrogen-cylinder': [2.35, 2.2, 0.6],
  regulator: [2.35, 3.6, 0.7],
  torch: [1.15, 1.15, 1.0],
  insulation: [-0.9, 0.75, 1.0],
};

export default function LineSetBenchScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D line set bench" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={7.0} viewHeight={5.0}>
      {/* Bench */}
      <Box at={[0, 0.55, 0.25]} size={[6.6, 0.18, 1.9]} color={dark} />
      {[-2.9, 2.9].map((x) => (
        <Box key={x} at={[x, 0.25, 0.25]} size={[0.14, 0.5, 1.6]} color={steel} />
      ))}
      {/* Pipe rack holding the line set */}
      {[-1.9, 0.9].map((x) => (
        <Box key={x} at={[x, 1.55, 0]} size={[0.12, 1.85, 0.5]} color={steel} />
      ))}
      {/* Suction line: copper core inside black insulation, one section bare */}
      <Pipe r={0.13} color={c('suction-line', black)}
        points={[[-2.7, 2.35, 0.1], [-1.2, 2.35, 0.1], [-0.35, 2.35, 0.1]]} />
      <Pipe r={0.085} color={copper}
        points={[[-0.35, 2.35, 0.1], [0.75, 2.35, 0.1], [1.6, 2.35, 0.1]]} />
      {/* Brazed joint coupling mid-run */}
      <Drum at={[0.2, 2.35, 0.1]} r={0.12} h={0.34} rot={[0, 0, Math.PI / 2]} color={c('brazed-joint', '#c0c6cc')} />
      <Ring at={[0.2, 2.35, 0.1]} r={0.115} tube={0.02} rot={[0, Math.PI / 2, 0]} color={c('brazed-joint', brass)} />
      {/* Liquid line below, bare copper throughout */}
      <Pipe r={0.05} color={c('liquid-line', copper)}
        points={[[-2.7, 1.8, 0.2], [-0.5, 1.8, 0.2], [1.6, 1.8, 0.2]]} />
      {/* Nitrogen cylinder + regulator at the right end */}
      <group position={[2.3, 0.64, -0.15]}>
        <Drum at={[0, 1.05, 0]} r={0.34} h={2.1} color={c('nitrogen-cylinder', '#3f6212')} />
        <mesh position={[0, 2.14, 0]} scale={[0.34, 0.2, 0.34]}>
          <sphereGeometry args={[1, 24, 10]} />
          <meshStandardMaterial color={c('nitrogen-cylinder', '#3f6212')} metalness={0.35} roughness={0.42} />
        </mesh>
        <Drum at={[0, 2.36, 0]} r={0.07} h={0.16} color={brass} sides={6} />
        <group position={[0, 2.52, 0]}>
          <Box at={[0, 0, 0]} size={[0.4, 0.16, 0.16]} color={c('regulator', brass)} />
          {[-0.13, 0.13].map((x) => (
            <Drum key={x} at={[x, 0.14, 0]} r={0.09} h={0.1} rot={face} color={c('regulator', nickel)} />
          ))}
          <Drum at={[0, -0.14, 0]} r={0.06} h={0.12} color={c('regulator', black)} />
        </group>
        {/* Purge hose from the regulator to the line set */}
        <Pipe r={0.028} color={black}
          points={[[2.2, 3.1, 0], [1.4, 2.9, 0.3], [0.75, 2.5, 0.25]]} />
      </group>
      {/* Torch resting on the bench, hose coiled */}
      <group position={[1.05, 0.72, 0.7]} rotation={[0, -0.5, 0]}>
        <Drum at={[0, 0.1, 0]} r={0.07} h={0.55} rot={[Math.PI / 2, 0, 0]} color={c('torch', brass)} />
        <Pipe r={0.035} color={c('torch', '#d7282c')}
          points={[[0, 0.1, 0.3], [0.05, 0.35, 0.42], [0.1, 0.62, 0.45]]} />
        <Box at={[-0.28, 0.08, -0.15]} size={[0.34, 0.16, 0.5]} color={c('torch', black)} round={0.03} />
      </group>
      <Pipe r={0.03} color="#d7282c"
        points={[[1.0, 0.7, 0.45], [0.4, 0.66, 0.8], [-0.3, 0.68, 0.6]]} />
      {/* Cut insulation piece beside the lines */}
      <group position={[-1.15, 0.72, 0.65]} rotation={[0, 0.4, 0]}>
        <Drum at={[0, 0, 0]} r={0.15} h={0.7} rot={[Math.PI / 2, 0, 0]} color={c('insulation', black)} />
        <Drum at={[0, 0, 0.36]} r={0.09} h={0.02} rot={face} color={copper} />
      </group>
    </HvacSceneShell>
  );
}
