'use client';

/** Centrifugal low-pressure chiller: evaporator and condenser barrels,
 * compressor with its motor, purge unit, rupture disc, control panel and
 * the chilled/condenser water piping. The largest scene in the library. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, Ring, pick,
  brass, copper, dark, nickel, steel, teal, face, side, type Vec,
} from './primitives';

const SCENE_ID = 'low-pressure-chiller';

const PINS: Record<string, Vec> = {
  'evaporator-barrel': [-1.6, 1.15, 1.0],
  'condenser-barrel': [-1.5, 2.85, 0.7],
  compressor: [1.35, 3.3, 0.7],
  'purge-unit': [0.15, 3.95, 0.6],
  'rupture-disc': [-2.6, 1.7, 0.8],
  'control-panel': [2.75, 1.6, 0.9],
  'water-piping': [2.3, 0.6, 1.0],
};

function Barrel({ y, z, id, color, active }: { y: number; z: number; id: string; color: string; active: string | null }) {
  const cc = pick(active, id, color);
  return (
    <group position={[0, y, z]}>
      <Drum at={[0, 0, 0]} r={0.62} h={3.9} rot={side} color={cc} />
      {[-1.98, 1.98].map((x) => (
        <Drum key={x} at={[x, 0, 0]} r={0.66} h={0.1} rot={side} color={dark} />
      ))}
      {[-1.2, 0, 1.2].map((x) => (
        <Ring key={x} at={[x, 0, 0]} r={0.63} tube={0.035} rot={side} color={dark} />
      ))}
      {[-1.3, 1.3].map((x) => (
        <Box key={x} at={[x, -0.78, 0]} size={[0.5, 0.35, 0.9]} color={dark} />
      ))}
    </group>
  );
}

export default function LowPressureChillerScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D low-pressure chiller" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={7.6} viewHeight={5.2}>
      <Box at={[0, 0.05, 0]} size={[6.8, 0.1, 2.6]} color={dark} />
      {/* Barrels: evaporator low/front, condenser high/back */}
      <Barrel y={1.05} z={0.45} id="evaporator-barrel" color={teal} active={selected} />
      <Barrel y={2.62} z={-0.55} id="condenser-barrel" color="#387a96" active={selected} />
      {/* Compressor + motor bridging the barrels at the right end */}
      <group position={[1.55, 2.62, -0.1]}>
        <Drum at={[0, 0.35, 0]} r={0.5} h={0.9} color={c('compressor', '#1d3048')} />
        <Drum at={[0, 1.0, 0]} r={0.34} h={0.5} color={c('compressor', steel)} />
        <Pipe r={0.16} color={steel} points={[[0, -0.2, 0.2], [0, -0.75, 0.45], [-0.3, -1.05, 0.55]]} />
      </group>
      {/* Purge unit on top of the condenser */}
      <group position={[-0.5, 3.42, -0.55]}>
        <Box at={[0, 0.18, 0]} size={[0.95, 0.5, 0.6]} color={c('purge-unit', nickel)} round={0.04} />
        <Drum at={[0.62, 0.3, 0]} r={0.17} h={0.42} color={c('purge-unit', steel)} />
        <Pipe r={0.04} color={copper} points={[[-0.2, -0.05, 0], [-0.2, -0.3, 0]]} />
      </group>
      {/* Rupture disc on the evaporator shell */}
      <group position={[-2.15, 1.5, 0.75]}>
        <Drum at={[0, 0, 0]} r={0.14} h={0.22} rot={face} color={brass} sides={6} />
        <Drum at={[0, 0, 0.13]} r={0.17} h={0.05} rot={face} color={c('rupture-disc', '#d7282c')} />
      </group>
      {/* Control panel on a stand */}
      <group position={[2.62, 0.1, 0.75]}>
        <Box at={[0, 0.55, 0]} size={[0.14, 1.1, 0.14]} color={dark} />
        <Box at={[0, 1.5, 0]} size={[0.85, 1.05, 0.22]} color={c('control-panel', '#23384a')} round={0.04} />
        <Box at={[0, 1.62, 0.12]} size={[0.6, 0.5, 0.02]} color={c('control-panel', '#62dcee')} />
        {[-0.2, 0, 0.2].map((x) => (
          <Drum key={x} at={[x, 1.18, 0.12]} r={0.045} h={0.04} rot={face} color={brass} />
        ))}
      </group>
      {/* Water piping: chilled water out of the evaporator, condenser water at the back */}
      <Pipe r={0.14} color={c('water-piping', '#1887ea')}
        points={[[-2.05, 1.05, 0.45], [-2.6, 1.05, 0.6], [-2.95, 0.7, 0.8], [-2.95, 0.25, 0.9]]} />
      <Pipe r={0.14} color={c('water-piping', '#f35446')}
        points={[[2.05, 2.62, -0.55], [2.7, 2.62, -0.5], [3.0, 2.2, -0.3]]} />
      <Pipe r={0.11} color={c('water-piping', steel)}
        points={[[2.05, 1.05, 0.45], [2.75, 1.0, 0.6], [3.05, 0.6, 0.8]]} />
    </HvacSceneShell>
  );
}
