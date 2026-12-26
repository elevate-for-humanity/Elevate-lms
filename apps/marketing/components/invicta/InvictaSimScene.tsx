'use client';

/**
 * The 3D studio floor for the Invicta simulation (Dec 26, 2026).
 *
 * Built with react-three-fiber on the platform's own simulation
 * patterns: the Canvas shell mirrors components/lms/hvac-3d/
 * HvacSceneShell.tsx (orthographic camera, capped dpr, demand
 * frameloop while idle, bounded OrbitControls, drei Html labels),
 * and the geometry is drawn with the shared primitives in
 * components/lms/hvac-3d/primitives.tsx (Box, Drum, gold palette) —
 * no external models, no new dependencies.
 *
 * The scene is driven entirely by props from InvictaSimDemo: the
 * active station (the job ticket flies there and the camera pans to
 * it), the visitor's palette pick (the workspace preview screen
 * re-skins), and whether the run is animating.
 */

import { useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import { Box, Drum, gold, type Vec } from '@/components/lms/hvac-3d/primitives';

export type SimStation = 'desk' | 'paris' | 'zora' | 'ellie' | 'lizzy' | 'workspace';

export type SimPalette = { hero: string; band: string; accent: string };

const NEUTRAL_PREVIEW: SimPalette = { hero: '#334155', band: '#0f172a', accent: '#64748b' };

const STATION_POS: Record<SimStation, { desk: Vec; focus: Vec }> = {
  desk: { desk: [0, 0, 3.4], focus: [0, 0.4, 0.6] },
  paris: { desk: [-3.4, 0, 1.5], focus: [-2.2, 0.5, 0.7] },
  zora: { desk: [3.4, 0, 1.5], focus: [2.2, 0.5, 0.7] },
  ellie: { desk: [-3.4, 0, -1.9], focus: [-2.2, 0.5, -1.2] },
  lizzy: { desk: [3.4, 0, -1.9], focus: [2.2, 0.5, -1.2] },
  workspace: { desk: [0, 0, -3.5], focus: [0, 0.6, -1.6] },
};

const CREW: { id: SimStation; name: string; role: string; color: string; flip: boolean }[] = [
  { id: 'paris', name: 'PARIS', role: 'builds', color: gold, flip: false },
  { id: 'zora', name: 'ZORA', role: 'checks', color: '#34d399', flip: false },
  { id: 'ellie', name: 'ELLIE', role: 'support', color: '#38bdf8', flip: true },
  { id: 'lizzy', name: 'LIZZY', role: 'polish + handoff', color: '#c084fc', flip: true },
];

type SceneProps = {
  station: SimStation;
  palette: SimPalette | null;
  animating: boolean;
  delivered: boolean;
  reducedMotion: boolean;
};

function Desk({ crew, active }: { crew: (typeof CREW)[number]; active: boolean }) {
  const [x, , z] = STATION_POS[crew.id].desk;
  const monitorZ = crew.flip ? z - 0.34 : z + 0.34;
  const figureZ = crew.flip ? z + 0.42 : z - 0.42;
  return (
    <group>
      {/* Desk block + top slab */}
      <Box at={[x, 0.3, z]} size={[2.0, 0.6, 1.05]} color="#1e293b" round={0.04} />
      <Box at={[x, 0.64, z]} size={[2.1, 0.08, 1.15]} color={active ? '#b45309' : '#334155'} round={0.03} />
      {/* Monitor + screen (glows gold while this station works) */}
      <Box at={[x, 1.05, monitorZ]} size={[1.05, 0.68, 0.06]} color="#0b1220" round={0.03} />
      <mesh position={[x, 1.05, monitorZ + (crew.flip ? -0.045 : 0.045)]}>
        <planeGeometry args={[0.92, 0.55]} />
        <meshStandardMaterial
          color={active ? '#f59e0b' : '#164e63'}
          emissive={active ? '#f59e0b' : '#0e7490'}
          emissiveIntensity={active ? 0.85 : 0.35}
        />
      </mesh>
      {/* Crew figure behind the desk */}
      <Drum at={[x, 0.95, figureZ]} r={0.21} h={0.62} color={crew.color} />
      <mesh position={[x, 1.48, figureZ]}>
        <sphereGeometry args={[0.17, 20, 14]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.6} metalness={0.1} />
      </mesh>
      {/* Active ring on the floor */}
      {active && (
        <mesh position={[x, 0.13, z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.25, 1.45, 40]} />
          <meshBasicMaterial color={gold} transparent opacity={0.75} />
        </mesh>
      )}
      <Html position={[x, 2.05, z]} center zIndexRange={[8, 1]}>
        <div
          style={{
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            borderRadius: 999,
            padding: '3px 10px',
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: 0.4,
            color: active ? '#0f172a' : '#e2e8f0',
            background: active ? gold : 'rgba(15,23,42,0.82)',
            border: `1px solid ${active ? gold : 'rgba(148,163,184,0.45)'}`,
          }}
        >
          {crew.name} · {crew.role}
        </div>
      </Html>
    </group>
  );
}

function WorkspaceZone({ palette, delivered }: { palette: SimPalette | null; delivered: boolean }) {
  const p = palette ?? NEUTRAL_PREVIEW;
  const [x, , z] = STATION_POS.workspace.desk;
  return (
    <group>
      {/* Raised platform */}
      <Box at={[x, 0.17, z]} size={[3.6, 0.34, 2.0]} color="#1e293b" round={0.05} />
      <Box at={[x, 0.36, z]} size={[3.7, 0.05, 2.1]} color={delivered ? '#b45309' : '#334155'} />
      {/* Preview screen: a standing browser window whose hero band and
          button take the visitor's chosen palette */}
      <group position={[x, 0, z - 0.35]} rotation={[-0.1, 0, 0]}>
        <Box at={[0, 1.55, 0]} size={[2.3, 1.55, 0.09]} color="#0b1220" round={0.04} />
        <mesh position={[0, 1.86, 0.06]}>
          <planeGeometry args={[2.1, 0.62]} />
          <meshStandardMaterial color={p.hero} emissive={p.hero} emissiveIntensity={0.25} />
        </mesh>
        <mesh position={[0, 1.28, 0.06]}>
          <planeGeometry args={[2.1, 0.5]} />
          <meshStandardMaterial color={p.band} emissive={p.band} emissiveIntensity={0.12} />
        </mesh>
        <mesh position={[0.62, 1.86, 0.07]}>
          <circleGeometry args={[0.11, 24]} />
          <meshStandardMaterial color={p.accent} emissive={p.accent} emissiveIntensity={0.5} />
        </mesh>
      </group>
      <Html position={[x - 1.15, 0.85, z + 0.75]} center zIndexRange={[8, 1]}>
        <div style={{ pointerEvents: 'none', whiteSpace: 'nowrap', borderRadius: 6, padding: '2px 8px', fontSize: 10, fontWeight: 800, color: '#e2e8f0', background: 'rgba(15,23,42,0.85)', border: '1px solid rgba(148,163,184,0.45)' }}>
          GitHub
        </div>
      </Html>
      <Html position={[x + 1.15, 0.85, z + 0.75]} center zIndexRange={[8, 1]}>
        <div style={{ pointerEvents: 'none', whiteSpace: 'nowrap', borderRadius: 6, padding: '2px 8px', fontSize: 10, fontWeight: 800, color: '#e2e8f0', background: 'rgba(15,23,42,0.85)', border: '1px solid rgba(148,163,184,0.45)' }}>
          Supabase
        </div>
      </Html>
      <Html position={[x, 2.85, z]} center zIndexRange={[8, 1]}>
        <div
          style={{
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            borderRadius: 999,
            padding: '3px 10px',
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: 0.4,
            color: '#e2e8f0',
            background: 'rgba(15,23,42,0.82)',
            border: '1px solid rgba(148,163,184,0.45)',
          }}
        >
          YOUR WORKSPACE
        </div>
      </Html>
      {delivered && (
        <Html position={[x, 1.5, z + 1.15]} center zIndexRange={[9, 1]}>
          <div
            style={{
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
              transform: 'rotate(-7deg)',
              borderRadius: 8,
              padding: '6px 14px',
              fontSize: 14,
              fontWeight: 900,
              letterSpacing: 1,
              color: '#052e16',
              background: '#4ade80',
              border: '2px solid #052e16',
              boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
            }}
          >
            ✓ VERIFIED LIVE
          </div>
        </Html>
      )}
    </group>
  );
}

const ticketTmp = new THREE.Vector3();

function Ticket({ station, delivered, reducedMotion }: { station: SimStation; delivered: boolean; reducedMotion: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const [sx, , sz] = STATION_POS[station].desk;
  const target: Vec = station === 'workspace' ? [sx, 0.95, sz + 0.55] : [sx, 1.62, sz];
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    ticketTmp.set(target[0], target[1], target[2]);
    if (reducedMotion) {
      g.position.copy(ticketTmp);
    } else {
      const s = 1 - Math.pow(0.002, Math.min(dt, 0.05));
      g.position.lerp(ticketTmp, s);
      g.position.y = target[1] + Math.sin(performance.now() / 480) * 0.045;
    }
  });
  return (
    <group ref={ref} position={[0, 1.2, 3.4]}>
      <Box at={[0, 0, 0]} size={[0.88, 0.1, 0.58]} color={gold} round={0.04} />
      <Box at={[0, 0.08, 0]} size={[0.68, 0.05, 0.4]} color="#fff7ed" round={0.02} />
      {delivered && (
        <mesh position={[0, 0.16, 0]}>
          <sphereGeometry args={[0.09, 16, 12]} />
          <meshStandardMaterial color="#4ade80" emissive="#22c55e" emissiveIntensity={0.9} />
        </mesh>
      )}
    </group>
  );
}

type OrbitLike = { target: THREE.Vector3; update: () => void };

function CameraRig({ station, reducedMotion }: { station: SimStation; reducedMotion: boolean }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as OrbitLike | null;
  const focusTmp = useRef(new THREE.Vector3());
  useFrame((_, dt) => {
    if (!controls) return;
    const baseZoom = Math.min(size.width / 12.6, size.height / 9.6);
    const zoomTarget = baseZoom * (station === 'desk' ? 1 : 1.16);
    const [fx, fy, fz] = STATION_POS[station].focus;
    focusTmp.current.set(fx, fy, fz);
    if (reducedMotion) {
      controls.target.copy(focusTmp.current);
      camera.zoom = zoomTarget;
    } else {
      const s = 1 - Math.pow(0.008, Math.min(dt, 0.05));
      controls.target.lerp(focusTmp.current, s);
      camera.zoom += (zoomTarget - camera.zoom) * s;
    }
    camera.updateProjectionMatrix();
    controls.update();
  });
  return null;
}

export default function InvictaSimScene({ station, palette, animating, delivered, reducedMotion }: SceneProps) {
  return (
    <div
      role="img"
      aria-label="3D studio floor: PARIS builds, ZORA checks, ELLIE supports, LIZZY polishes, and finished work lands in your workspace."
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        overflow: 'hidden',
        isolation: 'isolate',
        background: 'radial-gradient(ellipse at center, #1c1917 0%, #030712 78%)',
      }}
    >
      <Canvas
        orthographic
        camera={{ position: [7.5, 8, 10.5], near: 0.1, far: 80 }}
        dpr={[1, 1.75]}
        frameloop={animating ? 'always' : 'demand'}
        gl={{ antialias: true, alpha: true }}
      >
        <hemisphereLight args={['#fff7ed', '#44403c', 1.5]} />
        <directionalLight position={[-4, 7, 5]} intensity={2.0} />
        <directionalLight position={[6, 4, -3]} intensity={1.1} color="#fcd34d" />
        {/* Studio floor */}
        <mesh position={[0, -0.06, -0.2]}>
          <boxGeometry args={[11.6, 0.12, 8.8]} />
          <meshStandardMaterial color="#111827" roughness={0.9} metalness={0.1} />
        </mesh>
        <gridHelper args={[11.6, 23, '#92400e', '#1f2937']} position={[0, 0.005, -0.2]} />
        {CREW.map((crew) => (
          <Desk key={crew.id} crew={crew} active={station === crew.id} />
        ))}
        <WorkspaceZone palette={palette} delivered={delivered} />
        <Ticket station={station} delivered={delivered} reducedMotion={reducedMotion} />
        <CameraRig station={station} reducedMotion={reducedMotion} />
        <OrbitControls
          makeDefault
          enablePan={false}
          enableDamping={false}
          minAzimuthAngle={-0.9}
          maxAzimuthAngle={0.9}
          minPolarAngle={0.6}
          maxPolarAngle={1.5}
        />
      </Canvas>
    </div>
  );
}
