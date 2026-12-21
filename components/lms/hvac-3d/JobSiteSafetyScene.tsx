'use client';

/** Chapter 15 job-site props: the chapter work is hazard identification, so
 * the scene is the objects themselves — ladder, lockout/tagout disconnect,
 * an obstructed walkway, extinguisher, and the PPE station. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, Pipe, marks, pick,
  black, brass, dark, nickel, steel, type Vec,
} from './primitives';

const SCENE_ID = 'job-site-safety';

const PINS: Record<string, Vec> = {
  ladder: [-2.2, 3.3, 0.8],
  'disconnect-locked': [0.35, 2.9, 0.7],
  'walkway-obstruction': [1.15, 0.85, 1.1],
  extinguisher: [2.45, 1.5, 0.9],
  'ppe-station': [-1.5, 1.35, 1.0],
};

export default function JobSiteSafetyScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D job site safety props" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={7.2} viewHeight={5.2}>
      {/* Wall at the back + floor */}
      <Box at={[0, 2.2, -0.85]} size={[6.6, 4.4, 0.12]} color="#475a68" />
      <Box at={[0, 0.04, 0.4]} size={[6.6, 0.08, 2.6]} color={dark} />
      {/* Ladder leaning on the wall */}
      <group position={[-2.0, 0, 0]} rotation={[0.22, 0, 0]}>
        {[-0.32, 0.32].map((x) => (
          <Box key={x} at={[x, 1.9, 0]} size={[0.09, 3.8, 0.05]} color={c('ladder', '#f2bb2a')} />
        ))}
        <Bank size={[0.58, 0.06, 0.04]} color={c('ladder', steel)}
          transforms={marks(8).map((i) => [[0, 0.35 + i * 0.45, 0]])} />
      </group>
      {/* Disconnect with lockout hasp, padlock and tag */}
      <group position={[0.3, 2.35, -0.6]}>
        <Box at={[0, 0, 0]} size={[0.85, 1.15, 0.3]} color={c('disconnect-locked', '#8a97a3')} />
        <Box at={[0.22, 0.1, 0.18]} size={[0.09, 0.5, 0.06]} color={black} />
        <Box at={[0, -0.28, 0.2]} size={[0.4, 0.12, 0.05]} color={dark} />
        <Drum at={[0, -0.52, 0.22]} r={0.11} h={0.07} rot={[Math.PI / 2, 0, 0]} color={c('disconnect-locked', brass)} />
        <Box at={[0.3, -0.62, 0.22]} size={[0.26, 0.4, 0.02]} color={c('disconnect-locked', '#d7282c')} />
      </group>
      {/* PPE station: table with hard hat, vest, glasses */}
      <group position={[-0.95, 0.08, 0.75]}>
        <Box at={[0, 0.62, 0]} size={[1.5, 0.08, 0.8]} color={c('ppe-station', steel)} />
        {[-0.65, 0.65].map((x) => (
          <Box key={x} at={[x, 0.3, 0]} size={[0.08, 0.6, 0.7]} color={dark} />
        ))}
        <mesh position={[-0.4, 0.78, 0]} scale={[0.26, 0.16, 0.26]}>
          <sphereGeometry args={[1, 24, 12]} />
          <meshStandardMaterial color={c('ppe-station', '#f2bb2a')} metalness={0.2} roughness={0.5} />
        </mesh>
        <Box at={[0.25, 0.72, 0.05]} size={[0.45, 0.12, 0.35]} color={c('ppe-station', '#f97316')} />
        <Box at={[0.62, 0.68, 0.1]} size={[0.24, 0.05, 0.12]} color={c('ppe-station', nickel)} />
      </group>
      {/* Walkway obstruction: crate + cable across the walking path */}
      <group position={[1.15, 0.08, 0.9]}>
        <Box at={[0, 0.32, 0]} size={[0.72, 0.56, 0.6]} color={c('walkway-obstruction', '#8a6d3b')} />
        <Box at={[0, 0.32, 0.31]} size={[0.6, 0.4, 0.02]} color={dark} />
        <Pipe r={0.035} color={c('walkway-obstruction', black)}
          points={[[-0.5, 0.1, 0.3], [0.1, 0.06, 0.55], [0.75, 0.1, 0.35], [1.3, 0.07, 0.6]]} />
      </group>
      {/* Fire extinguisher by the wall */}
      <group position={[2.35, 0.08, 0.15]}>
        <Drum at={[0, 0.55, 0]} r={0.21} h={0.95} color={c('extinguisher', '#d7282c')} />
        <Drum at={[0, 1.1, 0]} r={0.07} h={0.18} color={brass} sides={6} />
        <Pipe r={0.03} color={black}
          points={[[0, 1.15, 0], [0.22, 1.05, 0.05], [0.26, 0.75, 0.08]]} />
        <Box at={[0, 0.62, 0.22]} size={[0.24, 0.3, 0.02]} color={nickel} />
      </group>
    </HvacSceneShell>
  );
}
