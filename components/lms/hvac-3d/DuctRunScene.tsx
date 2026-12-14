'use client';

/** Duct run: supply and return trunks, a branch take-off with its damper,
 * a louvered register, the return filter slot, and the coil plenum. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, marks, pick,
  dark, nickel, steel, teal, type Vec,
} from './primitives';

const SCENE_ID = 'duct-run';

const PINS: Record<string, Vec> = {
  'supply-trunk': [-1.9, 3.3, 0.8],
  'return-trunk': [-1.9, 1.35, 0.9],
  branch: [1.15, 2.5, 1.1],
  register: [2.6, 1.6, 1.0],
  damper: [0.75, 3.15, 0.9],
  'filter-slot': [-2.75, 1.3, 0.95],
  'coil-plenum': [-2.9, 3.35, 0.8],
};

export default function DuctRunScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D duct run" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={7.8} viewHeight={5.0}>
      {/* Coil plenum at the left, trunks running right */}
      <Box at={[-2.55, 2.9, 0]} size={[0.95, 1.5, 1.35]} color={c('coil-plenum', teal)} />
      <Bank size={[0.06, 1.3, 1.15]} color={steel}
        transforms={marks(5).map((i) => [[-2.55, 2.9, -0.5 + i * 0.25], [0, 0, 0.5]])} />
      {/* Supply trunk */}
      <Box at={[0.1, 2.95, 0]} size={[4.4, 0.95, 1.15]} color={c('supply-trunk', steel)} />
      <Bank size={[0.05, 0.99, 1.19]} color={dark}
        transforms={marks(6).map((i) => [[-1.9 + i * 0.8, 2.95, 0]])} />
      {/* Return trunk below, with the filter slot at its left end */}
      <Box at={[0.1, 1.15, 0.15]} size={[4.4, 0.8, 1.0]} color={c('return-trunk', '#7d93a5')} />
      <group position={[-2.05, 1.15, 0.15]}>
        <Box at={[0, 0, 0]} size={[0.14, 0.86, 1.06]} color={dark} />
        <Box at={[0.02, 0, 0]} size={[0.07, 0.72, 0.9]} color={c('filter-slot', '#62dcee')} />
      </group>
      {/* Branch take-off dropping from the supply trunk */}
      <group position={[1.35, 2.0, 0.35]} rotation={[0, 0, 0]}>
        <Box at={[0, 0.25, 0]} size={[0.62, 1.0, 0.62]} color={c('branch', steel)} />
        {/* Damper disc visible in the branch throat */}
        <Drum at={[0, 0.62, 0]} r={0.27} h={0.05} rot={[0.5, 0, 0]} color={c('damper', '#f2bb2a')} />
        <Drum at={[0.38, 0.62, 0]} r={0.05} h={0.2} rot={[0, 0, Math.PI / 2]} color={dark} />
      </group>
      {/* Register at the branch foot */}
      <group position={[1.35, 1.32, 0.35]}>
        <Box at={[0, 0, 0]} size={[0.78, 0.5, 0.14]} color={c('register', nickel)} />
        <Bank size={[0.66, 0.045, 0.03]} color={dark}
          transforms={marks(5).map((i) => [[0, -0.16 + i * 0.08, 0.08], [0.5, 0, 0]])} />
      </group>
      {/* Second register straight off the supply end */}
      <group position={[2.42, 2.95, 0]}>
        <Box at={[0, 0, 0.62]} size={[0.7, 0.55, 0.12]} color={c('register', nickel)} />
        <Bank size={[0.58, 0.04, 0.03]} color={dark}
          transforms={marks(5).map((i) => [[0, -0.15 + i * 0.075, 0.69], [0.5, 0, 0]])} />
      </group>
      {/* Hangers */}
      {[-1.4, 0.6, 2.0].map((x) => (
        <Box key={x} at={[x, 3.85, 0]} size={[0.06, 0.85, 0.06]} color={dark} />
      ))}
      <Box at={[0.3, 4.3, 0]} size={[4.6, 0.08, 0.08]} color={dark} />
    </HvacSceneShell>
  );
}
