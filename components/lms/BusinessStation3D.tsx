'use client';

import { Canvas } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import { canRenderWorkspace } from '@/lib/lms/immersive-lab.mjs';
import { useEffect, useState } from 'react';

export type BusinessStation3DProps = {
  sourceLabel: string;
  targetLabel: string;
  maxUnits: number;
  movedUnits: number;
  unitLabel: string;
  disabled?: boolean;
  onMove: (units: number) => void;
};

/** The same transfer changes the 3D blocks and the accessible task controls.
 * Each block is a labelled teaching unit, never a financial transaction. */
export default function BusinessStation3D(props: BusinessStation3DProps) {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    setSupported(canRenderWorkspace());
  }, []);
  if (supported !== true)
    return (
      <p role="status">
        {supported === null
          ? 'Checking 3D support…'
          : '3D is unavailable on this device. The transfer buttons and calculation fields below provide the same practice.'}
      </p>
    );
  return (
    <div
      className="h-80 rounded-xl bg-slate-100"
      aria-label="Interactive accounting transfer model"
    >
      <Canvas camera={{ position: [0, 4, 7], fov: 45 }}>
        <ambientLight intensity={0.8} />
        <directionalLight position={[2, 5, 3]} intensity={1.2} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]}>
          <planeGeometry args={[8, 4]} />
          <meshStandardMaterial color="#e2e8f0" />
        </mesh>
        {Array.from({ length: props.maxUnits }, (_, index) => {
          const moved = index < props.movedUnits;
          const offset = moved ? index : index - props.movedUnits;
          return (
            <mesh
              key={index}
              position={[
                (moved ? 1.7 : -1.7) + ((offset % 4) - 1.5) * 0.3,
                0.18 + Math.floor(offset / 4) * 0.3,
                0,
              ]}
              onClick={() => {
                if (!props.disabled) props.onMove(props.movedUnits + (moved ? -1 : 1));
              }}
            >
              <boxGeometry args={[0.25, 0.25, 0.25]} />
              <meshStandardMaterial color={moved ? '#0f766e' : '#475569'} />
            </mesh>
          );
        })}
        <Html position={[-1.7, 1.9, 0]} center>
          <div className="w-36 rounded bg-white p-2 text-center text-xs font-bold text-slate-900">
            {props.sourceLabel}: {props.maxUnits - props.movedUnits} blocks
          </div>
        </Html>
        <Html position={[1.7, 1.9, 0]} center>
          <div className="w-36 rounded bg-white p-2 text-center text-xs font-bold text-slate-900">
            {props.targetLabel}: {props.movedUnits} blocks
          </div>
        </Html>
        <OrbitControls enablePan={false} minDistance={5} maxDistance={11} />
      </Canvas>
    </div>
  );
}
