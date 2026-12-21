'use client';

/** Chapter 3 meter bench: a backboard training rig with the 24 V control
 * circuit — transformer, thermostat, contactor, relay, capacitor, load —
 * plus disconnect, fuse, and both diagnostic meters. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Bank, Box, Drum, Pipe, Ring, marks, pick,
  black, brass, copper, dark, nickel, steel, teal, face, side, type Vec,
} from './primitives';

const SCENE_ID = 'electrical-bench';

const PINS: Record<string, Vec> = {
  transformer: [-2.35, 3.6, 0.6],
  thermostat: [2.5, 3.7, 0.6],
  contactor: [-0.4, 2.9, 0.7],
  capacitor: [0.85, 2.6, 0.7],
  relay: [-1.45, 2.75, 0.7],
  disconnect: [-2.5, 1.6, 0.7],
  fuse: [-1.55, 1.75, 0.75],
  multimeter: [1.35, 0.75, 1.1],
  'clamp-meter': [2.55, 1.15, 1.0],
  load: [-0.35, 1.15, 0.8],
  switch: [0.65, 1.8, 0.75],
};

export default function ElectricalBenchScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D electrical training bench" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={7.2} viewHeight={5.4}>
      {/* Backboard + bench top */}
      <Box at={[0, 2.35, -0.32]} size={[6.1, 4.3, 0.12]} color="#475a68" />
      <Box at={[0, 0.12, 0.55]} size={[6.3, 0.24, 2.1]} color={dark} />
      {/* Transformer */}
      <group position={[-2.2, 3.15, 0]}>
        <Box at={[0, 0, 0]} size={[0.72, 0.62, 0.4]} color={c('transformer', black)} />
        <Bank size={[0.6, 0.03, 0.3]} color={steel}
          transforms={marks(7).map((i) => [[0, -0.24 + i * 0.08, 0.05]])} />
        <Drum at={[0, 0.42, 0]} r={0.09} h={0.18} color={brass} sides={6} />
      </group>
      {/* Thermostat */}
      <group position={[2.25, 3.3, 0]}>
        <Box at={[0, 0, 0]} size={[0.62, 0.85, 0.16]} color={c('thermostat', nickel)} round={0.05} />
        <Box at={[0, 0.12, 0.1]} size={[0.42, 0.3, 0.03]} color={dark} />
        <Drum at={[0, -0.24, 0.1]} r={0.09} h={0.05} rot={face} color={teal} />
      </group>
      {/* Contactor */}
      <group position={[-0.45, 2.5, 0]}>
        <Box at={[0, 0, 0]} size={[0.66, 0.8, 0.34]} color={c('contactor', black)} />
        <Box at={[0, 0.08, 0.2]} size={[0.4, 0.3, 0.06]} color={nickel} />
        {[-0.18, 0.18].map((x) => (
          <Drum key={x} at={[x, 0.48, 0.05]} r={0.07} h={0.12} color={brass} sides={6} />
        ))}
      </group>
      {/* Capacitor */}
      <group position={[0.75, 2.42, 0]}>
        <Drum at={[0, 0, 0]} r={0.19} h={0.78} color={c('capacitor', steel)} />
        <Drum at={[0, 0.44, 0]} r={0.15} h={0.08} color={dark} />
        {[-0.07, 0.07].map((x) => (
          <Drum key={x} at={[x, 0.53, 0]} r={0.03} h={0.1} color={brass} sides={6} />
        ))}
      </group>
      {/* Relay */}
      <group position={[-1.5, 2.42, 0]}>
        <Box at={[0, 0, 0]} size={[0.5, 0.62, 0.3]} color={c('relay', '#245cd6')} round={0.04} />
        <Bank size={[0.05, 0.09, 0.05]} color={brass}
          transforms={marks(4).map((i) => [[-0.15 + i * 0.1, -0.38, 0.05]])} />
      </group>
      {/* Disconnect + fuse */}
      <group position={[-2.35, 1.35, 0]}>
        <Box at={[0, 0, 0]} size={[0.58, 0.78, 0.26]} color={c('disconnect', '#8a97a3')} />
        <Box at={[0.16, 0, 0.16]} size={[0.08, 0.44, 0.06]} color={black} />
      </group>
      <group position={[-1.55, 1.45, 0]}>
        <Drum at={[0, 0, 0]} r={0.09} h={0.5} rot={side} color={c('fuse', nickel)} />
        {[-0.3, 0.3].map((x) => (
          <Drum key={x} at={[x, 0, 0]} r={0.11} h={0.1} rot={side} color={brass} />
        ))}
      </group>
      {/* Resistive load: element coil */}
      <group position={[-0.4, 1.05, 0.1]}>
        <Box at={[0, -0.28, 0]} size={[1.0, 0.08, 0.4]} color={dark} />
        {marks(6).map((i) => (
          <Ring key={i} at={[-0.38 + i * 0.15, 0, 0]} r={0.13} tube={0.022} color={c('load', '#f35446')} />
        ))}
      </group>
      {/* Switch */}
      <group position={[0.62, 1.5, 0]}>
        <Box at={[0, 0, 0]} size={[0.34, 0.5, 0.2]} color={c('switch', nickel)} />
        <Box at={[0, 0.05, 0.13]} size={[0.08, 0.22, 0.05]} color={black} rot={[0.3, 0, 0]} />
      </group>
      {/* Multimeter on the bench */}
      <group position={[1.3, 0.62, 0.85]} rotation={[-0.5, 0.2, 0]}>
        <Box at={[0, 0, 0]} size={[0.55, 0.85, 0.14]} color={c('multimeter', '#f2bb2a')} round={0.05} />
        <Box at={[0, 0.2, 0.08]} size={[0.38, 0.26, 0.02]} color={dark} />
        <Drum at={[0, -0.18, 0.08]} r={0.13} h={0.05} rot={face} color={black} />
      </group>
      <Pipe points={[[1.45, 0.35, 1.0], [1.1, 0.28, 1.35], [0.6, 0.3, 1.2]]} r={0.02} color="#d7282c" />
      <Pipe points={[[1.2, 0.35, 1.0], [0.95, 0.27, 1.4], [0.35, 0.3, 1.3]]} r={0.02} color={black} />
      {/* Clamp meter around a conductor */}
      <group position={[2.35, 0.95, 0.8]}>
        <Pipe points={[[0, -0.55, 0], [0, 0.62, 0]]} r={0.045} color={copper} />
        <Ring at={[0, 0.28, 0]} r={0.21} tube={0.055} color={c('clamp-meter', '#f35446')} />
        <Box at={[0, -0.18, 0]} size={[0.3, 0.5, 0.16]} color={c('clamp-meter', black)} round={0.04} />
        <Box at={[0, -0.1, 0.09]} size={[0.18, 0.14, 0.02]} color={nickel} />
      </group>
      {/* Control wiring runs */}
      <Pipe points={[[-1.85, 3.2, 0.18], [-1.2, 3.3, 0.22], [-0.5, 2.95, 0.22]]} r={0.025} color="#d7282c" />
      <Pipe points={[[1.95, 3.1, 0.15], [1.2, 3.0, 0.2], [0.85, 2.9, 0.2]]} r={0.025} color="#f2bb2a" />
      <Pipe points={[[-0.45, 2.05, 0.2], [-0.42, 1.5, 0.25], [-0.4, 1.35, 0.2]]} r={0.03} color={copper} />
    </HvacSceneShell>
  );
}
