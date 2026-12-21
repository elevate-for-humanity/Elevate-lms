'use client';

/** Refrigerant recovery machine on its bench: inlet/outlet ports, compressor,
 * condenser fan, filter port, power switch and pressure gauge, with the
 * platform scale the recovered charge is weighed on. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, Pipe, Ring, marks, pick,
  black, brass, dark, nickel, steel, teal, face, type Vec,
} from './primitives';

const SCENE_ID = 'recovery-machine';

const PINS: Record<string, Vec> = {
  'inlet-port': [-1.55, 2.15, 0.85],
  'outlet-port': [-0.75, 2.15, 0.85],
  compressor: [-1.15, 3.1, 0.6],
  'condenser-fan': [0.35, 2.6, 0.85],
  'filter-port': [0.95, 2.15, 0.85],
  'power-switch': [-0.2, 1.75, 0.9],
  'pressure-gauge': [-1.7, 3.35, 0.7],
  scale: [2.15, 0.65, 0.9],
};

export default function RecoveryMachineScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D refrigerant recovery machine" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={6.4} viewHeight={5.0}>
      {/* Bench */}
      <Box at={[0, 0.55, 0.2]} size={[6.2, 0.18, 1.9]} color={dark} />
      {/* Machine case (front open so the compressor shows) */}
      <group position={[-0.9, 0.64, 0]}>
        <Box at={[0, 1.05, -0.55]} size={[2.9, 2.1, 0.1]} color={teal} />
        {[-1.4, 1.4].map((x) => (
          <Box key={x} at={[x, 1.05, 0]} size={[0.1, 2.1, 1.2]} color={teal} />
        ))}
        <Box at={[0, 2.12, 0]} size={[2.9, 0.1, 1.2]} color={teal} />
        {/* Compressor inside */}
        <Drum at={[-0.55, 0.75, 0]} r={0.42} h={0.95} color={c('compressor', black)} />
        <mesh position={[-0.55, 1.28, 0]} scale={[0.42, 0.2, 0.42]}>
          <sphereGeometry args={[1, 24, 10]} /><meshStandardMaterial color={c('compressor', black)} />
        </mesh>
        {/* Condenser fan behind its grille */}
        <group position={[0.75, 1.15, 0.42]}>
          <Ring at={[0, 0, 0]} r={0.5} tube={0.05} rot={face} color={dark} />
          <Bank size={[0.09, 0.42, 0.03]} color={c('condenser-fan', nickel)}
            transforms={marks(5).map((i) => [[0, 0, 0.02], [0, 0, (i * Math.PI * 2) / 5]])} />
          <Drum at={[0, 0, 0]} r={0.13} h={0.16} rot={face} color={steel} />
        </group>
        {/* Front panel: ports, filter, switch */}
        <Box at={[0, 0.32, 0.58]} size={[2.9, 0.5, 0.08]} color={dark} />
        <group position={[-0.95, 0.32, 0.66]}>
          <Drum at={[0, 0, 0]} r={0.11} h={0.2} rot={face} color={c('inlet-port', brass)} sides={6} />
          <Drum at={[0, 0, 0.14]} r={0.07} h={0.1} rot={face} color="#1887ea" sides={8} />
        </group>
        <group position={[-0.35, 0.32, 0.66]}>
          <Drum at={[0, 0, 0]} r={0.11} h={0.2} rot={face} color={c('outlet-port', brass)} sides={6} />
          <Drum at={[0, 0, 0.14]} r={0.07} h={0.1} rot={face} color="#f35446" sides={8} />
        </group>
        <Drum at={[1.0, 0.32, 0.62]} r={0.14} h={0.3} rot={face} color={c('filter-port', steel)} />
        <group position={[0.35, 0.32, 0.64]}>
          <Box at={[0, 0, 0]} size={[0.2, 0.26, 0.08]} color={black} />
          <Box at={[0, 0.03, 0.06]} size={[0.06, 0.14, 0.04]} color={c('power-switch', '#d7282c')} rot={[0.35, 0, 0]} />
        </group>
        {/* Pressure gauge on top */}
        <group position={[-1.05, 2.35, 0.1]}>
          <Drum at={[0, 0, 0]} r={0.3} h={0.12} rot={face} color={c('pressure-gauge', brass)} />
          <Drum at={[0, 0, 0.07]} r={0.24} h={0.02} rot={face} color={nickel} />
          <Pipe points={[[0, 0, 0.09], [0.12, 0.09, 0.09]]} r={0.018} color={black} />
        </group>
      </group>
      {/* Platform scale beside the machine */}
      <group position={[1.95, 0.64, 0.35]}>
        <Box at={[0, 0.06, 0]} size={[1.15, 0.12, 1.0]} color={c('scale', steel)} round={0.03} />
        <Box at={[0.42, 0.5, -0.32]} size={[0.09, 0.85, 0.09]} color={dark} />
        <Box at={[0.42, 0.98, -0.26]} size={[0.42, 0.3, 0.1]} color={c('scale', black)} />
        <Box at={[0.42, 0.98, -0.2]} size={[0.3, 0.18, 0.02]} color={nickel} />
      </group>
    </HvacSceneShell>
  );
}
