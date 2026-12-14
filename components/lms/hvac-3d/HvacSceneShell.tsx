'use client';

/**
 * Shared Canvas shell for the HVAC 3D scene library: orthographic camera,
 * demand frameloop, capped dpr, numbered Html pins and orbit controls —
 * generalized from the Assembly inside components/lms/HvacEquipmentScene.tsx.
 * Scene geometry is built with its base at y = 0 in geometry coordinates;
 * the shell offsets the group and draws the ground beneath it.
 */

import { useLayoutEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import { gold, half, type Vec } from './primitives';

export type HvacScenePin = { id: string; label: string; position: Vec };

export type HvacSceneProps = {
  selected: string | null;
  onSelect: (key: string) => void;
  /**
   * Tier-2 framework wiring (Hvac3dTaskPlayer via the scene adapter): when
   * provided, a pin click ALSO reports a part interaction, so the click can
   * answer an identify-part task instead of only selecting the part. Plain
   * scene browsing (workbook viewers) omits it and clicks only select.
   */
  onPartInteract?: (key: string) => void;
  /** Parts the learner has already identified — their pins render emerald. */
  identifiedPartIds?: string[];
  /** Parts with a tool attached — their pins render violet with a badge dot. */
  attachedPartIds?: string[];
  /** Current exercise part states, for scenes that reflect them in geometry. */
  partStates?: Record<string, string | number>;
  /** Disables pin interaction while a save is in flight. */
  disabled?: boolean;
};

type ShellProps = HvacSceneProps & {
  sceneId: string;
  label: string;
  pins: HvacScenePin[];
  /** World width/height used for the fit zoom; defaults match the split-system scene. */
  viewWidth?: number;
  viewHeight?: number;
  children: ReactNode;
};

function SceneAssembly({ pins, selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled, viewWidth = 7.55, viewHeight = 5.85, children }: Omit<ShellProps, 'sceneId' | 'label'>) {
  const { camera, size, invalidate, gl } = useThree();
  const orbit = useRef<ComponentRef<typeof OrbitControls>>(null);
  const zoom = Math.min(size.width / viewWidth, size.height / viewHeight);
  useLayoutEffect(() => {
    const control = orbit.current;
    control?.reset();
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    invalidate();
    const host = gl.domElement.closest<HTMLElement>('[data-hvac-scene]');
    function keyboard(event: KeyboardEvent) {
      if (!control || !host || event.target !== host) return;
      const key = event.key;
      if (key === 'ArrowLeft' || key === 'ArrowRight')
        control.setAzimuthalAngle(control.getAzimuthalAngle() + (key === 'ArrowLeft' ? 0.15 : -0.15));
      else if (key === 'ArrowDown' || key === 'ArrowUp')
        control.setPolarAngle(control.getPolarAngle() + (key === 'ArrowDown' ? 0.13 : -0.13));
      else if (['+', '=', '-'].includes(key))
        camera.zoom = Math.min(zoom * 2, Math.max(zoom * 0.72, camera.zoom * (key === '-' ? 0.88 : 1.14)));
      else if (key === 'Home') {
        control.reset();
        camera.zoom = zoom;
      } else return;
      event.preventDefault();
      camera.updateProjectionMatrix();
      control.update();
      invalidate();
    }
    host?.addEventListener('keydown', keyboard);
    return () => host?.removeEventListener('keydown', keyboard);
  }, [camera, gl, invalidate, zoom]);

  return <>
    <hemisphereLight args={['#f0f8ff', '#9db5cd', 1.65]} />
    <directionalLight position={[-3, 6, 5]} intensity={2.2} />
    <directionalLight position={[6, 3, -3]} intensity={1.4} color="#7ddfff" />
    <group position={[0, -2.06, 0]}>
      <gridHelper args={[24, 48, '#2b465d', '#1d394e']} position={[0, -0.08, 0]} />
      <mesh position={[0, -0.04, 0]} rotation={[-half, 0, 0]} scale={[3.65, 1.72, 1]}>
        <circleGeometry args={[1, 64]} /><meshBasicMaterial color="#091c2b" />
      </mesh>
      {children}
      {pins.map(({ id, label, position }, i) => {
        const isSelected = selected === id;
        const identified = identifiedPartIds?.includes(id) ?? false;
        const attached = attachedPartIds?.includes(id) ?? false;
        const background = isSelected ? gold : identified ? '#12805c' : attached ? '#6d4bd8' : '#036080';
        const boxShadow = isSelected
          ? '0 0 0 5px #ffbb3566'
          : attached
            ? '0 0 0 4px #6d4bd866, 0 1px 6px 2px #00182999'
            : identified
              ? '0 0 0 4px #12805c55, 0 1px 6px 2px #00182999'
              : '0 1px 6px 2px #00182999';
        const title = `${label}${identified ? ' (identified)' : ''}${attached ? ' (tool attached)' : ''}`;
        return (
          <Html key={id} position={position} center zIndexRange={[8, 1]}>
            <button type="button" title={title} aria-label={`Inspect ${label.toLowerCase()}`}
              data-part-id={id}
              data-identified={identified || undefined} data-attached={attached || undefined}
              aria-pressed={isSelected} disabled={disabled}
              onClick={() => { onSelect(id); onPartInteract?.(id); }}
              style={{
                position: 'relative',
                width: 36, height: 36, padding: 0, borderRadius: '50%', border: '2px solid white',
                font: 'bold 16px system-ui', cursor: 'pointer', touchAction: 'manipulation',
                color: isSelected ? '#152535' : 'white',
                background, boxShadow,
              }}>{i + 1}{attached && (
                <span aria-hidden="true" style={{
                  position: 'absolute', top: -5, right: -5, width: 13, height: 13,
                  borderRadius: '50%', background: '#6d4bd8', border: '2px solid white',
                }} />
              )}</button>
          </Html>
        );
      })}
    </group>
    <OrbitControls ref={orbit} makeDefault enablePan={false} enableDamping={false}
      minAzimuthAngle={-1.04} maxAzimuthAngle={1.04} minPolarAngle={0.61} maxPolarAngle={1.62}
      minZoom={zoom * 0.72} maxZoom={zoom * 2} />
  </>;
}

export default function HvacSceneShell({ sceneId, label, ...rest }: ShellProps) {
  return (
    <div data-hvac-scene={sceneId} tabIndex={0} role="group"
      aria-label={`${label}. Drag or use arrow keys to orbit. Pinch or use plus and minus to zoom. Home resets the view.`}
      style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden',
        isolation: 'isolate', background: 'radial-gradient(ellipse at center, #25475b 0%, #0d2133 80%)' }}>
      <Canvas orthographic camera={{ position: [3.1, 3.25, 11], near: 0.1, far: 60 }}
        dpr={[1, 1.6]} frameloop="demand" gl={{ antialias: true, alpha: true }}>
        <SceneAssembly {...rest} />
      </Canvas>
    </div>
  );
}
