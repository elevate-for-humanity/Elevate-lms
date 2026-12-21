'use client';

import { Suspense, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import type { Hvac3dLabView } from '@/lib/lms/hvac-simulation-types';

type Vec = [number, number, number];

type Props = {
  view: Hvac3dLabView;
  selectedHose: string | null;
  disabled: boolean;
  onHotspot: (hotspotId: string) => void;
  onValve: (valveId: string) => void;
};

const steel = '#97afc0';
const darkSteel = '#33566b';
const copper = '#ed884b';
const brass = '#f6b94d';
const black = '#13232e';

function Pipe({
  points,
  r = 0.035,
  color = copper,
}: {
  points: Vec[];
  r?: number;
  color?: string;
}) {
  const path = useMemo(
    () =>
      new THREE.CatmullRomCurve3(
        points.map((point) => new THREE.Vector3(...point)),
        false,
        'centripetal',
      ),
    [points],
  );
  return (
    <mesh>
      <tubeGeometry args={[path, points.length * 8, r, 10, false]} />
      <meshStandardMaterial color={color} metalness={0.34} roughness={0.38} />
    </mesh>
  );
}

function FanAssembly() {
  const blades = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (blades.current) blades.current.rotation.y += delta * 1.6;
  });
  return (
    <group position={[0, 1.38, 0]}>
      <mesh>
        <torusGeometry args={[0.42, 0.035, 10, 40]} />
        <meshStandardMaterial color={darkSteel} metalness={0.3} roughness={0.5} />
      </mesh>
      <group ref={blades} rotation={[Math.PI / 2, 0, 0]}>
        {[0, 1, 2].map((index) => (
          <mesh key={index} rotation={[0, 0, (index * Math.PI * 2) / 3]} position={[0, 0, 0]}>
            <boxGeometry args={[0.62, 0.16, 0.015]} />
            <meshStandardMaterial color={steel} metalness={0.3} roughness={0.45} />
          </mesh>
        ))}
      </group>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.11, 0.11, 0.09, 24]} />
        <meshStandardMaterial color={black} metalness={0.35} roughness={0.42} />
      </mesh>
    </group>
  );
}

function Marker({
  position,
  number,
  state,
  onClick,
}: {
  position: Vec;
  number: number;
  state: 'pending' | 'found' | 'inactive';
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const color = state === 'found' ? '#22c55e' : hovered ? '#facc15' : '#ef4444';
  return (
    <group position={position}>
      <mesh
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        onPointerOver={() => setHovered(true)}
        onPointerOut={() => setHovered(false)}
      >
        <sphereGeometry args={[0.075, 16, 16]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.55}
          transparent
          opacity={state === 'inactive' ? 0.45 : 0.9}
        />
      </mesh>
      <Html center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
        <span
          aria-hidden="true"
          style={{
            display: 'grid',
            placeItems: 'center',
            border: '2px solid white',
            background: state === 'found' ? '#166534' : hovered ? '#1d4ed8' : '#b91c1c',
            color: 'white',
            width: 21,
            height: 21,
            borderRadius: '50%',
            font: 'bold 12px sans-serif',
          }}
        >
          {number}
        </span>
      </Html>
    </group>
  );
}

function ValveMarker({
  position,
  label,
  active,
  connected,
  onClick,
}: {
  position: Vec;
  label: string;
  active: boolean;
  connected: boolean;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const color = connected ? '#22c55e' : hovered && active ? '#facc15' : brass;
  return (
    <group position={position}>
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.045, 0.045, 0.14, 16]} />
        <meshStandardMaterial color={brass} metalness={0.55} roughness={0.3} />
      </mesh>
      <mesh
        position={[0, 0.09, 0]}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        onPointerOver={() => setHovered(true)}
        onPointerOut={() => setHovered(false)}
      >
        <sphereGeometry args={[0.085, 16, 16]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={active || connected ? 0.5 : 0.15}
          transparent
          opacity={0.95}
        />
      </mesh>
      {active && (
        <Html center position={[0, 0.24, 0]} style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
          <span
            style={{
              background: 'rgba(19,35,46,0.88)',
              color: 'white',
              padding: '2px 7px',
              borderRadius: 6,
              font: '600 11px sans-serif',
              whiteSpace: 'nowrap',
            }}
          >
            {label}
          </span>
        </Html>
      )}
    </group>
  );
}

function CondenserUnit({ view }: { view: Hvac3dLabView }) {
  const capacitorHot = view.phase === 'capacitor';
  return (
    <group>
      {/* Cabinet shell — translucent so the learner works on the real parts. */}
      <mesh position={[0, 0.75, 0]}>
        <boxGeometry args={[1.2, 1.5, 1.2]} />
        <meshStandardMaterial
          color={steel}
          transparent
          opacity={0.16}
          roughness={0.5}
          metalness={0.2}
          depthWrite={false}
        />
      </mesh>
      {/* Cabinet frame posts */}
      {[
        [-0.6, -0.6],
        [0.6, -0.6],
        [-0.6, 0.6],
        [0.6, 0.6],
      ].map(([x, z]) => (
        <mesh key={`${x}-${z}`} position={[x, 0.75, z]}>
          <boxGeometry args={[0.05, 1.5, 0.05]} />
          <meshStandardMaterial color={darkSteel} metalness={0.3} roughness={0.5} />
        </mesh>
      ))}
      {/* Condenser coil fin banks on the inner side walls */}
      {[-0.52, 0.52].map((x) =>
        [0.35, 0.6, 0.85, 1.1].map((y) => (
          <mesh key={`${x}-${y}`} position={[x, y, 0]}>
            <boxGeometry args={[0.04, 0.2, 1.05]} />
            <meshStandardMaterial color="#c7d8e2" metalness={0.45} roughness={0.35} />
          </mesh>
        )),
      )}
      <FanAssembly />
      {/* Compressor */}
      <mesh position={[0.15, 0.32, 0.1]}>
        <cylinderGeometry args={[0.23, 0.25, 0.6, 28]} />
        <meshStandardMaterial color={black} metalness={0.35} roughness={0.42} />
      </mesh>
      <mesh position={[0.15, 0.66, 0.1]}>
        <sphereGeometry args={[0.16, 20, 12]} />
        <meshStandardMaterial color={black} metalness={0.35} roughness={0.42} />
      </mesh>
      {/* Electrical compartment with capacitor + contactor */}
      <RoundedBox args={[0.55, 0.62, 0.1]} radius={0.02} position={[-0.28, 0.42, 0.52]}>
        <meshStandardMaterial color={darkSteel} metalness={0.3} roughness={0.5} />
      </RoundedBox>
      <mesh position={[-0.35, 0.38, 0.6]}>
        <cylinderGeometry args={[0.07, 0.07, 0.24, 20]} />
        <meshStandardMaterial
          color="#d9e9f1"
          metalness={0.6}
          roughness={0.25}
          emissive={capacitorHot ? '#f59e0b' : '#000000'}
          emissiveIntensity={capacitorHot ? 0.45 : 0}
        />
      </mesh>
      <mesh position={[-0.15, 0.45, 0.6]}>
        <boxGeometry args={[0.15, 0.19, 0.07]} />
        <meshStandardMaterial color="#402d18" metalness={0.2} roughness={0.6} />
      </mesh>
      {/* Refrigerant lines out the right side to the service valves */}
      <Pipe
        points={[
          [0.3, 0.5, 0.22],
          [0.55, 0.5, 0.22],
          [0.66, 0.5, 0.22],
          [0.85, 0.42, 0.22],
          [0.95, 0.1, 0.22],
          [0.95, 0.02, 0.22],
        ]}
        r={0.05}
        color={black}
      />
      <Pipe
        points={[
          [0.3, 0.28, 0.22],
          [0.55, 0.28, 0.22],
          [0.66, 0.28, 0.22],
          [0.82, 0.2, 0.22],
          [0.88, 0.05, 0.22],
        ]}
        r={0.026}
        color={copper}
      />
    </group>
  );
}

function Manifold({ view, selectedHose }: { view: Hvac3dLabView; selectedHose: string | null }) {
  const origin: Vec = [0.05, 0.34, 1.3];
  return (
    <group>
      <RoundedBox args={[0.56, 0.36, 0.09]} radius={0.03} position={origin}>
        <meshStandardMaterial color={black} metalness={0.3} roughness={0.5} />
      </RoundedBox>
      {view.hoses.map((hose, index) => {
        const gaugeX = origin[0] + (index === 0 ? -0.15 : 0.15);
        return (
          <group key={hose.hoseId}>
            <mesh position={[gaugeX, origin[1] + 0.03, origin[2] + 0.06]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.105, 0.105, 0.035, 28]} />
              <meshStandardMaterial color={hose.color} metalness={0.4} roughness={0.35} />
            </mesh>
            <mesh position={[gaugeX, origin[1] + 0.03, origin[2] + 0.082]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.085, 0.085, 0.012, 28]} />
              <meshStandardMaterial color="#f4f8fa" metalness={0.1} roughness={0.2} />
            </mesh>
          </group>
        );
      })}
      {view.hoses.map((hose) => {
        const attached = view.valves.find((valve) => valve.id === hose.attachedValveId);
        if (attached) {
          return (
            <Pipe
              key={hose.hoseId}
              points={[
                [origin[0] + (hose.hoseId === 'low-side' ? -0.15 : 0.15), origin[1] - 0.16, origin[2]],
                [attached.position[0] + 0.25, 0.16, 0.85],
                [attached.position[0] + 0.12, attached.position[1] - 0.05, 0.55],
                attached.position,
              ]}
              r={0.028}
              color={hose.color}
            />
          );
        }
        if (selectedHose === hose.hoseId) {
          return (
            <mesh
              key={hose.hoseId}
              position={[origin[0] + (hose.hoseId === 'low-side' ? -0.42 : 0.42), 0.16, 1.25]}
              rotation={[Math.PI / 2, 0, 0]}
            >
              <torusGeometry args={[0.13, 0.028, 10, 28]} />
              <meshStandardMaterial color={hose.color} metalness={0.2} roughness={0.5} />
            </mesh>
          );
        }
        return null;
      })}
    </group>
  );
}

export default function HvacCondenserLab3D({
  view,
  selectedHose,
  disabled,
  onHotspot,
  onValve,
}: Props) {
  const connectedValveIds = new Set(view.hoses.map((hose) => hose.attachedValveId).filter(Boolean));
  return (
    <div className="relative isolate h-[430px] w-full overflow-hidden rounded-xl bg-slate-100">
      <Canvas camera={{ position: [2.6, 2.1, 3.1], fov: 42 }} shadows="percentage" gl={{ antialias: true }}>
        <ambientLight intensity={0.55} />
        <directionalLight position={[5, 8, 5]} intensity={1.1} castShadow />
        <directionalLight position={[-3, 4, -2]} intensity={0.35} />
        <Suspense fallback={null}>
          <group position={[0, -0.72, 0]}>
            <CondenserUnit view={view} />
            <Manifold view={view} selectedHose={selectedHose} />
            {view.hotspots.map((hotspot, index) => (
              <Marker
                key={hotspot.id}
                position={hotspot.position}
                number={index + 1}
                state={
                  view.phase === 'identify'
                    ? hotspot.identified
                      ? 'found'
                      : 'pending'
                    : hotspot.identified
                      ? 'found'
                      : 'inactive'
                }
                onClick={() => {
                  if (!disabled && view.phase === 'identify') onHotspot(hotspot.id);
                }}
              />
            ))}
            {view.valves.map((valve) => (
              <ValveMarker
                key={valve.id}
                position={valve.position}
                label={valve.id === 'suction-service-valve' ? 'Suction valve' : 'Liquid valve'}
                active={view.phase === 'gauges'}
                connected={connectedValveIds.has(valve.id)}
                onClick={() => {
                  if (!disabled && view.phase === 'gauges') onValve(valve.id);
                }}
              />
            ))}
          </group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.74, 0]} receiveShadow>
            <circleGeometry args={[3.4, 40]} />
            <meshStandardMaterial color="#dbe5ec" roughness={0.9} />
          </mesh>
        </Suspense>
        <OrbitControls
          enablePan={false}
          minDistance={2.2}
          maxDistance={7}
          minPolarAngle={0.25}
          maxPolarAngle={Math.PI / 2}
        />
      </Canvas>
    </div>
  );
}
