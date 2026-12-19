'use client';

/**
 * Shared three.js primitives for the HVAC 3D scene library.
 * Extracted from components/lms/HvacEquipmentScene.tsx so every library
 * scene draws with the same palette, materials and instancing pattern.
 * Primitives only — no external model files, no new dependencies.
 */

import { useLayoutEffect, useMemo, useRef } from 'react';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

export type Vec = [number, number, number];

export const steel = '#97afc0';
export const dark = '#23384a';
export const nickel = '#d9e9f1';
export const copper = '#ed884b';
export const teal = '#018488';
export const brass = '#f6b94d';
export const black = '#13232e';
export const gold = '#ffbb35';

export const half = Math.PI / 2;
export const side: Vec = [0, 0, half];
export const face: Vec = [half, 0, 0];

export const marks = (count: number) => Array.from({ length: count }, (_, i) => i);

/** Highlight color for the currently selected part, base color otherwise. */
export const pick = (active: string | null, id: string, base: string) =>
  active === id ? gold : base;

export function Box({ at, size, color, rot, round }: {
  at: Vec; size: Vec; color: string; rot?: Vec; round?: number;
}) {
  const material = <meshStandardMaterial color={color} metalness={0.28} roughness={0.51} />;
  return round ? (
    <RoundedBox args={size} radius={round} smoothness={2} position={at} rotation={rot}>{material}</RoundedBox>
  ) : (
    <mesh position={at} rotation={rot}><boxGeometry args={size} />{material}</mesh>
  );
}

// One draw call per bank of identical pleats, vents, or blades.
export function Bank({ transforms, size, color }: { transforms: [Vec, Vec?][]; size: Vec; color: string }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const part = new THREE.Object3D();
    transforms.forEach(([pos, rot], index) => {
      part.position.set(...pos);
      part.rotation.set(...(rot || ([0, 0, 0] as Vec)));
      part.updateMatrix();
      mesh.setMatrixAt(index, part.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [transforms]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, transforms.length]}>
      <boxGeometry args={size} /><meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
    </instancedMesh>
  );
}

export function Drum({ at, r, h, color, rot, sides = 32 }: {
  at: Vec; r: number; h: number; color: string; rot?: Vec; sides?: number;
}) {
  return (
    <mesh position={at} rotation={rot}>
      <cylinderGeometry args={[r, r, h, sides]} />
      <meshStandardMaterial color={color} roughness={0.42} metalness={0.35} />
    </mesh>
  );
}

export function Pipe({ points, r = 0.04, color = copper }: { points: Vec[]; r?: number; color?: string }) {
  const path = useMemo(() => new THREE.CatmullRomCurve3(
    points.map((point) => new THREE.Vector3(...point)), false, 'centripetal',
  ), [points]);
  return (
    <mesh>
      <tubeGeometry args={[path, points.length * 6, r, 8, false]} />
      <meshStandardMaterial color={color} metalness={0.34} roughness={0.38} />
    </mesh>
  );
}

export function Ring({ at, r, tube, color, rot }: { at: Vec; r: number; tube: number; color: string; rot?: Vec }) {
  return <mesh position={at} rotation={rot}>
    <torusGeometry args={[r, tube, 7, 48]} /><meshStandardMaterial color={color} metalness={0.3} roughness={0.45} />
  </mesh>;
}
