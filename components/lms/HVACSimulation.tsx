'use client';

import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls, useGLTF } from '@react-three/drei';
import * as THREE from 'three';

type Hotspot = {
  id: string;
  label: string;
  description: string;
  position: [number, number, number];
};

type HVACSimulationProps = {
  modelPath: string;
  title?: string;
  hotspots?: Hotspot[];
  requiredHotspotIds?: string[];
  onComplete?: () => void;
  onInspect?: (hotspotId: string) => boolean;
};

// Maps hotspot IDs to GLB mesh names for highlighting
const HOTSPOT_TO_MESH: Record<string, string[]> = {
  compressor: ['Compressor'],
  'fan-motor': ['FanMotor', 'TopGrille'],
  capacitor: ['Capacitor'],
  contactor: ['Contactor'],
  'condenser-coil': ['Casing'],
  'refrigerant-lines': ['RefLine1', 'RefLine2'],
  'service-valves': ['RefLine1', 'RefLine2'],
};

const HIGHLIGHT_COLOR = new THREE.Color('#3b82f6');
const HIGHLIGHT_EMISSIVE = new THREE.Color('#3b82f6');

function Model({
  modelPath,
  selectedHotspotId,
}: {
  modelPath: string;
  selectedHotspotId: string | null;
}) {
  const { scene } = useGLTF(modelPath);
  const invalidate = useThree((state) => state.invalidate);
  const groupRef = useRef<THREE.Group>(null);
  const originalMaterials = useRef<Map<string, THREE.Material>>(new Map());

  const clonedScene = useMemo(() => {
    const clone = scene.clone();
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        // Store original material for un-highlighting
        const mesh = child as THREE.Mesh;
        if (!originalMaterials.current.has(mesh.name)) {
          originalMaterials.current.set(mesh.name, mesh.material as THREE.Material);
        }
        // useGLTF caches materials. Keep the cutaway and highlights local to this viewer.
        mesh.material = (mesh.material as THREE.MeshStandardMaterial).clone();
        if (mesh.name === 'Casing') {
          mesh.material.transparent = true;
          mesh.material.opacity = 0.19;
          mesh.material.depthWrite = false;
        }
      }
    });
    return clone;
  }, [scene]);

  useEffect(
    () => () => {
      clonedScene.traverse((child) => {
        if ((child as THREE.Mesh).isMesh)
          ((child as THREE.Mesh).material as THREE.Material).dispose();
      });
    },
    [clonedScene],
  );

  // Highlight/unhighlight meshes when selection changes
  useEffect(() => {
    const highlightNames = selectedHotspotId ? HOTSPOT_TO_MESH[selectedHotspotId] || [] : [];

    clonedScene.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const orig = originalMaterials.current.get(mesh.name) as
          | THREE.MeshStandardMaterial
          | undefined;

        if (highlightNames.includes(mesh.name)) {
          mat.emissive = HIGHLIGHT_EMISSIVE;
          mat.emissiveIntensity = 0.4;
        } else if (orig) {
          mat.emissive = orig.emissive || new THREE.Color(0x000000);
          mat.emissiveIntensity = orig.emissiveIntensity || 0;
        }
      }
    });
    invalidate();
  }, [selectedHotspotId, clonedScene, invalidate]);

  return <primitive ref={groupRef} object={clonedScene} />;
}

function Assembly({ children }: { children: ReactNode }) {
  const { width, height } = useThree((state) => state.size);
  const scale = 1.14 * Math.min(1, width / Math.max(1, height));
  return (
    <group scale={scale} position={[0, -0.7 * scale, 0]}>
      {children}
    </group>
  );
}

function HotspotMarker({
  hotspot,
  number,
  isClicked,
  onClick,
}: {
  hotspot: Hotspot;
  number: number;
  isClicked: boolean;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <group position={hotspot.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        onPointerOver={() => setHovered(true)}
        onPointerOut={() => setHovered(false)}
      >
        <sphereGeometry args={[0.07, 16, 16]} />
        <meshStandardMaterial
          color={isClicked ? '#22c55e' : hovered ? '#facc15' : '#ef4444'}
          emissive={isClicked ? '#22c55e' : hovered ? '#facc15' : '#ef4444'}
          emissiveIntensity={0.6}
          transparent
          opacity={0.85}
        />
      </mesh>

      <Html center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
        <span
          aria-hidden="true"
          style={{
            display: 'grid',
            placeItems: 'center',
            border: '2px solid white',
            background: isClicked ? '#166534' : hovered ? '#1d4ed8' : '#b91c1c',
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

export default function HVACSimulation({
  modelPath,
  title = 'HVAC Equipment Simulation',
  hotspots = [],
  requiredHotspotIds = [],
  onComplete,
  onInspect,
}: HVACSimulationProps) {
  const [clickedIds, setClickedIds] = useState<Set<string>>(new Set());
  const [selectedHotspot, setSelectedHotspot] = useState<Hotspot | null>(null);

  const handleClick = (hotspot: Hotspot) => {
    if (onInspect && !onInspect(hotspot.id)) return;
    setSelectedHotspot(hotspot);
    setClickedIds((prev) => {
      const next = new Set(prev);
      next.add(hotspot.id);
      const allDone = requiredHotspotIds.every((id) => next.has(id));
      if (allDone && !requiredHotspotIds.every((id) => prev.has(id))) {
        setTimeout(() => onComplete?.(), 600);
      }
      return next;
    });
  };

  const progress = requiredHotspotIds.length
    ? Math.round(
        (requiredHotspotIds.filter((id) => clickedIds.has(id)).length / requiredHotspotIds.length) *
          100,
      )
    : 0;

  return (
    <div className="rounded-2xl border bg-white shadow-sm overflow-hidden">
      {title && (
        <div className="border-b bg-slate-50 px-5 py-3">
          <h3 className="text-lg font-bold text-slate-900">{title}</h3>
          <p className="text-sm text-slate-600 mt-0.5">
            Select a marker or component name to{' '}
            {onInspect ? 'view simulated readings' : 'identify it'}. Drag to rotate the cutaway
            model.
          </p>
        </div>
      )}

      <div className="relative isolate h-[370px] w-full overflow-hidden bg-slate-100">
        <Canvas
          camera={{ position: [2.5, 2, 2.5], fov: 45 }}
          frameloop="demand"
          shadows="percentage"
          gl={{ antialias: true }}
        >
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 8, 5]} intensity={1} castShadow />
          <directionalLight position={[-3, 4, -2]} intensity={0.3} />

          <Suspense fallback={null}>
            <Assembly>
              <Model modelPath={modelPath} selectedHotspotId={selectedHotspot?.id || null} />
              {hotspots.map((h, index) => (
                <HotspotMarker
                  key={h.id}
                  hotspot={h}
                  number={index + 1}
                  isClicked={clickedIds.has(h.id)}
                  onClick={() => handleClick(h)}
                />
              ))}
            </Assembly>
          </Suspense>

          <OrbitControls
            enablePan={false}
            minDistance={2}
            maxDistance={6}
            minPolarAngle={0.3}
            maxPolarAngle={Math.PI / 2}
          />
        </Canvas>
      </div>

      {/* Info panel */}
      <div className="border-t px-5 py-4 space-y-3">
        <div>
          <div className="flex justify-between text-sm mb-1">
            <span className="font-semibold text-slate-700">
              {onInspect ? 'Inspection points opened' : 'Components identified'}
            </span>
            <span className="text-slate-500">
              {requiredHotspotIds.filter((id) => clickedIds.has(id)).length} /{' '}
              {requiredHotspotIds.length}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200">
            <div
              className="h-2 rounded-full bg-brand-green-500 transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {selectedHotspot && (
          <div aria-live="polite" className="rounded-lg bg-slate-50 border p-3">
            <div className="font-semibold text-slate-900">{selectedHotspot.label}</div>
            <p className="text-sm text-slate-600 mt-1">
              {hotspots.find((h) => h.id === selectedHotspot.id)?.description}
            </p>
          </div>
        )}

        <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
          {hotspots.map((h, index) => (
            <button
              type="button"
              key={h.id}
              aria-pressed={selectedHotspot?.id === h.id}
              onClick={() => handleClick(h)}
              className={`flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${
                clickedIds.has(h.id)
                  ? 'bg-brand-green-50 text-brand-green-800'
                  : 'bg-slate-50 text-slate-500'
              }`}
            >
              {clickedIds.has(h.id) ? (
                <svg
                  className="w-4 h-4 text-brand-green-600 flex-shrink-0"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              ) : (
                <div className="w-4 h-4 rounded-full border-2 border-slate-300 flex-shrink-0" />
              )}
              <span>
                <span aria-hidden="true">{index + 1}. </span>
                {h.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
