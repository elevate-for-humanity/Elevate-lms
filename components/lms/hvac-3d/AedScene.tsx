'use client';

/** Chapter 16 emergency prop scene (flagged optional in the manifest — it is
 * medical equipment, not HVAC): AED unit with its pads and cable, first aid
 * kit, and the emergency information card. */

import HvacSceneShell, { type HvacSceneProps } from './HvacSceneShell';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import {
  Box, Drum, Pipe, pick,
  dark, nickel, steel, type Vec,
} from './primitives';

const SCENE_ID = 'aed';

const PINS: Record<string, Vec> = {
  'aed-unit': [-0.85, 2.5, 0.8],
  pads: [0.85, 1.7, 0.9],
  cable: [0.35, 2.6, 0.8],
  'first-aid-kit': [1.95, 1.15, 0.8],
  'emergency-card': [-1.95, 1.5, 0.9],
};

export default function AedScene({ selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: HvacSceneProps) {
  const c = (id: string, base: string) => pick(selected, id, base);
  const pins = getSceneParts(SCENE_ID).map((p) => ({ id: p.id, label: p.label, position: PINS[p.id] }));
  return (
    <HvacSceneShell sceneId={SCENE_ID} label="3D AED and first aid props" pins={pins}
      selected={selected} onSelect={onSelect} onPartInteract={onPartInteract}
      identifiedPartIds={identifiedPartIds} attachedPartIds={attachedPartIds} disabled={disabled} viewWidth={6.0} viewHeight={4.6}>
      {/* Wall + table */}
      <Box at={[0, 2.1, -0.7]} size={[5.6, 4.2, 0.12]} color="#475a68" />
      <Box at={[0, 0.62, 0.35]} size={[5.4, 0.14, 1.7]} color={dark} />
      {/* AED unit, lid open */}
      <group position={[-0.85, 0.69, 0.3]}>
        <Box at={[0, 0.55, 0]} size={[1.15, 1.1, 0.32]} color={c('aed-unit', '#f2bb2a')} round={0.07} />
        <Box at={[0, 1.28, -0.12]} size={[1.15, 0.5, 0.08]} color={c('aed-unit', '#d9a41f')} rot={[-0.5, 0, 0]} />
        <Box at={[0, 0.68, 0.18]} size={[0.8, 0.5, 0.02]} color={dark} />
        <Drum at={[-0.32, 0.3, 0.18]} r={0.09} h={0.04} rot={[Math.PI / 2, 0, 0]} color={c('aed-unit', '#158863')} />
        <Box at={[0.25, 0.32, 0.18]} size={[0.3, 0.12, 0.02]} color={nickel} />
      </group>
      {/* Pads on the table, cable back to the unit */}
      <group position={[0.55, 0.72, 0.6]}>
        <Box at={[0, 0.03, 0]} size={[0.5, 0.06, 0.62]} color={c('pads', nickel)} round={0.03} />
        <Box at={[0.42, 0.03, 0.1]} size={[0.5, 0.06, 0.62]} color={c('pads', '#e8f1f5')} round={0.03} />
      </group>
      <Pipe r={0.028} color={c('cable', '#23384a')}
        points={[[-0.35, 1.15, 0.55], [0.1, 0.85, 0.85], [0.55, 0.8, 0.95], [0.95, 0.8, 0.95]]} />
      {/* First aid kit */}
      <group position={[1.85, 0.69, 0.3]}>
        <Box at={[0, 0.42, 0]} size={[0.95, 0.8, 0.3]} color={c('first-aid-kit', '#e8f1f5')} round={0.04} />
        <Box at={[0, 0.42, 0.17]} size={[0.34, 0.11, 0.02]} color="#d7282c" />
        <Box at={[0, 0.42, 0.17]} size={[0.11, 0.34, 0.02]} color="#d7282c" />
        <Box at={[0, 0.9, 0]} size={[0.4, 0.08, 0.1]} color={steel} />
      </group>
      {/* Emergency information card on a stand */}
      <group position={[-2.0, 0.69, 0.45]} rotation={[0, 0.35, 0]}>
        <Box at={[0, 0.42, 0]} size={[0.66, 0.85, 0.04]} color={c('emergency-card', '#e8f1f5')} />
        <Box at={[0, 0.68, 0.03]} size={[0.5, 0.1, 0.01]} color="#d7282c" />
        {[0.48, 0.36, 0.24].map((y) => (
          <Box key={y} at={[0, y, 0.03]} size={[0.48, 0.045, 0.01]} color={steel} />
        ))}
        <Box at={[0, 0.02, -0.08]} size={[0.5, 0.05, 0.24]} color={dark} />
      </group>
    </HvacSceneShell>
  );
}
