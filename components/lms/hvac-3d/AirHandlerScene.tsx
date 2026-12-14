'use client';

/** Standalone indoor air handler: cabinet, blower + motor, evaporator A-coil,
 * drain pan, filter, disconnect, and the electric heat element bank that
 * closes the chapter 4 electric-resistance-heat gap. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, Pipe, Ring, marks, pick,
  black, brass, copper, dark, gold, nickel, steel, teal, face, type Vec,
} from './primitives';

const SCENE_ID = 'air-handler';

const PINS: Record<string, Vec> = {
  cabinet: [-1.35, 4.35, 0.9],
  blower: [-0.62, 1.35, 1.05],
  'blower-motor': [0.95, 1.1, 0.95],
  coil: [0.85, 3.6, 0.85],
  filter: [-1.15, 0.32, 1.35],
  'drain-pan': [1.25, 2.35, 0.95],
  disconnect: [1.62, 2.9, 0.75],
  'element-bank': [-0.95, 2.75, 0.95],
};

export default function AirHandlerScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D air handler" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={4.6} viewHeight={5.6}>
      {/* Cabinet frame */}
      <Box at={[0, 2.1, -0.75]} size={[2.2, 4.1, 0.09]} color={c('cabinet', dark)} />
      {[-1.05, 1.05].map((x) => (
        <Box key={x} at={[x, 2.1, 0]} size={[0.11, 4.14, 1.6]} color={c('cabinet', steel)} />
      ))}
      {[0.08, 4.16].map((y) => (
        <Box key={y} at={[0, y, 0]} size={[2.2, 0.1, 1.66]} color={c('cabinet', steel)} />
      ))}
      {/* Filter slot at the base */}
      <Box at={[0, 0.35, 0.42]} size={[1.95, 0.34, 1.66]} color={c('filter', '#62dcee')} />
      <Bank size={[0.038, 0.21, 0.055]} color={nickel}
        transforms={marks(24).map((i) => [[1.9 * (i / 23 - 0.5), 0.35, 1.28], [0, 0, 0.24]])} />
      {/* Blower wheel + motor */}
      <group position={[-0.35, 1.28, 0.05]}>
        <Drum at={[0, 0, -0.12]} r={0.56} h={0.9} rot={face} color={steel} />
        <Bank size={[0.048, 0.19, 0.23]} color={c('blower', nickel)}
          transforms={marks(28).map((i) => {
            const a = i * Math.PI / 14;
            return [[Math.sin(a) * 0.4, Math.cos(a) * 0.4, 0.42], [0, 0, -a + 0.4]];
          })} />
        <Ring at={[0, 0, 0.55]} r={0.5} tube={0.038} color={c('blower', steel)} />
      </group>
      <Drum at={[0.62, 1.28, 0.5]} r={0.3} h={0.52} rot={face} color={c('blower-motor', teal)} />
      <Drum at={[0.62, 1.28, 0.82]} r={0.13} h={0.14} rot={face} color={nickel} sides={8} />
      {/* Electric heat element bank */}
      <group position={[0, 2.62, 0.1]}>
        <Box at={[0, 0, -0.3]} size={[1.8, 0.62, 0.06]} color={dark} />
        {marks(3).map((row) => marks(5).map((i) => (
          <Ring key={`${row}-${i}`} at={[-0.64 + i * 0.32, -0.18 + row * 0.18, 0.1]}
            r={0.085} tube={0.02} color={c('element-bank', '#f35446')} />
        )))}
      </group>
      {/* Evaporator A-coil over its drain pan */}
      <Box at={[0, 2.98, 0.05]} size={[1.94, 0.12, 1.55]} color={c('drain-pan', teal)} />
      {[-1, 1].map((sign) => (
        <group key={sign} position={[0.44 * sign, 3.62, 0]} rotation={[0, 0, sign * 0.42]}>
          <Box at={[0, 0, 0]} size={[0.23, 1.3, 1.3]} color={c('coil', teal)} />
          <Bank size={[0.31, 0.025, 1.36]} color={steel}
            transforms={marks(22).map((i) => [[0, -0.63 + i * 0.06, 0]])} />
        </group>
      ))}
      <Pipe points={[[-0.8, 3.0, 0.7], [-0.4, 3.06, 0.9], [0.4, 3.06, 0.9], [0.8, 3.0, 0.7]]} r={0.035} color={copper} />
      {/* Disconnect on the right jamb */}
      <group position={[1.28, 2.85, 0.45]}>
        <Box at={[0, 0, 0]} size={[0.34, 0.52, 0.18]} color={c('disconnect', black)} />
        <Box at={[0.05, 0, 0.12]} size={[0.07, 0.3, 0.05]} color={brass} />
      </group>
    </HvacSceneShell>
  );
}
