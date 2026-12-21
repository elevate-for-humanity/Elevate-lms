'use client';

import { useLayoutEffect, useMemo, useRef, type ComponentRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

type System = 'split' | 'furnace' | 'heatPump';
type Vec = [number, number, number];
type Part = [string, string, Vec];
type Props = {
  system: System;
  selected: string | null;
  onSelect: (key: string) => void;
  /** Tier-2 framework wiring: a pin click also reports a part interaction. */
  onPartInteract?: (key: string) => void;
  /** Parts already identified in the exercise — pins render emerald. */
  identifiedPartIds?: string[];
  /** Parts with a tool attached — pins render violet with a badge dot. */
  attachedPartIds?: string[];
  /** Disables pin interaction while a save is in flight. */
  disabled?: boolean;
};

const steel = '#97afc0', dark = '#23384a', nickel = '#d9e9f1', copper = '#ed884b';
const teal = '#018488', brass = '#f6b94d', black = '#13232e', gold = '#ffbb35';
const half = Math.PI / 2;
const side: Vec = [0, 0, half], face: Vec = [half, 0, 0];
const marks = (count: number) => Array.from({ length: count }, (_, i) => i);

function Box({ at, size, color, rot, round }: {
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
function Bank({ transforms, size, color }: { transforms: [Vec, Vec?][]; size: Vec; color: string }) {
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

function Drum({ at, r, h, color, rot, sides = 32 }: {
  at: Vec; r: number; h: number; color: string; rot?: Vec; sides?: number;
}) {
  return (
    <mesh position={at} rotation={rot}>
      <cylinderGeometry args={[r, r, h, sides]} />
      <meshStandardMaterial color={color} roughness={0.42} metalness={0.35} />
    </mesh>
  );
}

function Pipe({ points, r = 0.04, color = copper }: { points: Vec[]; r?: number; color?: string }) {
  const path = useMemo(() => new THREE.CatmullRomCurve3(
    points.map(point => new THREE.Vector3(...point)), false, 'centripetal',
  ), [points]);
  return (
    <mesh>
      <tubeGeometry args={[path, points.length * 6, r, 8, false]} />
      <meshStandardMaterial color={color} metalness={0.34} roughness={0.38} />
    </mesh>
  );
}

function Ring({ at, r, tube, color, rot }: { at: Vec; r: number; tube: number; color: string; rot?: Vec }) {
  return <mesh position={at} rotation={rot}>
    <torusGeometry args={[r, tube, 7, 48]} /><meshStandardMaterial color={color} metalness={0.3} roughness={0.45} />
  </mesh>;
}

function Cabinet({ furnace, active }: { furnace: boolean; active: string | null }) {
  const width = furnace ? 2.64 : 2.16;
  const edge = width / 2 - 0.06;
  const filter = active === 'filter' ? gold : '#62dcee';
  return (
    <group>
      <Box at={[0, 2, -0.8]} size={[width, 3.9, 0.09]} color={dark} />
      {[-1, 1].map(sign => <group key={sign}>
        <Box at={[sign * edge, 2, 0]} size={[0.11, 3.94, 1.68]} color={steel} />
        <Box at={[sign * edge, 2, 0.84]} size={[0.13, 3.96, 0.09]} color={nickel} />
        {[0.23, 1.95, 3.83].map(y =>
          <Drum key={y} at={[sign * edge, y, 0.9]} r={0.036} h={0.035} rot={face} sides={6} color={dark} />)}
      </group>)}
      {[0.1, 0.61, 1.95, 3.94].map(y =>
        <Box key={y} at={[0, y, 0]} size={[width, 0.1, 1.73]} color={steel} />)}
      <Box at={[0, 0.35, 0.44]} size={[width - 0.26, 0.34, 1.74]} color={filter} />
      <Box at={[0, 0.35, 1.32]} size={[width - 0.37, 0.23, 0.04]} color={dark} />
      <Bank size={[0.038, 0.21, 0.055]} color={nickel}
        transforms={marks(24).map(i => [[(width - 0.46) * (i / 23 - 0.5), 0.35, 1.35], [0, 0, 0.24]])} />
      <group position={[furnace ? -0.39 : 0, 1.3, 0.1]}>
        <Box at={[0, 0.46, -0.04]} size={[1.47, 0.32, 0.67]} color={dark} />
        <Drum at={[0, 0, -0.15]} r={0.59} h={0.96} rot={face} color={steel} />
        <Drum at={[0, 0, 0.32]} r={0.54} h={0.15} rot={face} color={black} />
        <Bank size={[0.048, 0.19, 0.23]} color={active === 'blower' ? gold : nickel}
          transforms={marks(28).map(i => {
            const a = i * Math.PI / 14;
            return [[Math.sin(a) * 0.41, Math.cos(a) * 0.41, 0.49], [0, 0, -a + 0.4]];
          })} />
        <Ring at={[0, 0, 0.61]} r={0.518} tube={0.038} color={active === 'blower' ? gold : steel} />
        <Drum at={[0, 0, 0.39]} r={0.26} h={0.34} rot={face} color={teal} />
        <Drum at={[0, 0, 0.6]} r={0.115} h={0.11} rot={face} color={nickel} sides={8} />
      </group>
    </group>
  );
}

function IndoorCoil({ active }: { active: string | null }) {
  return <>
    <Box at={[0, 4.18, -0.03]} size={[1.82, 0.42, 1.32]} color={steel} />
    <Box at={[0, 4.38, -0.03]} size={[1.89, 0.06, 1.38]} color={nickel} />
    <Box at={[0, 4.42, -0.03]} size={[1.68, 0.04, 1.17]} color={dark} />
    {[-1, 1].map(sign => <group key={sign} position={[0.43 * sign, 2.95, 0]} rotation={[0, 0, sign * 0.42]}>
      <Box at={[0, 0, 0]} size={[0.23, 1.75, 1.3]} color={active === 'evaporator-coil' ? gold : teal} />
      <Bank size={[0.31, 0.025, 1.36]} color={steel}
        transforms={marks(29).map(i => [[0, -0.85 + i * 0.06, 0]])} />
      {marks(6).map(i => {
        const y = i * 0.29 - 0.79;
        return <Pipe key={i} points={[[0, y, 0.64], [0, y, 0.77], [0, y + 0.08, 0.81], [0, y + 0.16, 0.77], [0, y + 0.16, 0.64]]} />;
      })}
    </group>)}
    <Box at={[0, 2.09, 0.05]} size={[1.9, 0.12, 1.51]} color={active === 'drain-pan' ? gold : teal} />
    <Pipe points={[[-0.85, 2.12, 0.66], [-0.47, 2.21, 0.82], [0.47, 2.21, 0.82], [0.85, 2.12, 0.66]]} />
  </>;
}

function Fan({ active }: { active: string | null }) {
  return <group position={[0, 2.98, 0]}>
    <Drum at={[0, 0, 0]} r={1.12} h={0.03} color={black} />
    {marks(5).map(i => <group key={i} rotation={[0, 2 * Math.PI * i / 5, 0]}>
      <mesh position={[0.56, 0.075, 0.08]} rotation={[0.08, -0.26, 0.02]} scale={[0.5, 0.036, 0.175]}>
        <sphereGeometry args={[1, 20, 8]} /><meshStandardMaterial color={steel} />
      </mesh>
    </group>)}
    <Drum at={[0, 0.1, 0]} r={0.22} h={0.16} color={active === 'fan-motor' ? gold : nickel} />
    {marks(7).map(i => <Ring key={i} at={[0, 0.185, 0]} r={0.24 + i * 0.143}
      tube={0.017} color={i === 6 ? nickel : dark} rot={face} />)}
    <Bank size={[2.17, 0.032, 0.03]} color={dark}
      transforms={marks(5).map(i => [[0, 0.205, 0], [0, Math.PI * i / 5, 0]])} />
  </group>;
}

function Outdoor({ pump, active }: { pump: boolean; active: string | null }) {
  const frame = pump ? '#387a96' : steel;
  return <group>
    <Box at={[0, 0.095, 0]} size={[3.12, 0.18, 2.72]} color="#576d80" round={0.05} />
    <Box at={[0, 2.86, 0]} size={[2.96, 0.2, 2.58]} color={frame} round={0.06} />
    <Fan active={active} />
    <Box at={[0, 1.46, -1.17]} size={[2.84, 2.55, 0.11]} color={teal} />
    <Box at={[1.36, 1.46, 0]} size={[0.1, 2.56, 2.35]} color="#165968" />
    <Bank size={[0.085, 0.037, 2.34]} color={steel}
      transforms={marks(25).map(i => [[1.434, 0.28 + i * 0.1, 0]])} />
    <Box at={[0.94, 1.46, 1.07]} size={[0.9, 2.52, 0.1]} color={active === 'coil' ? gold : teal} />
    <Bank size={[0.025, 2.48, 0.06]} color={active === 'coil' ? gold : steel}
      transforms={marks(19).map(i => [[0.54 + i * 0.045, 1.46, 1.14]])} />
    {marks(8).map(i => {
      const y = 0.36 + i * 0.292;
      return <Pipe key={i} r={0.037} points={[[1.37, y, 1.2], [0.49, y, 1.2], [0.39, y + 0.077, 1.2],
        [0.49, y + 0.15, 1.2], [1.37, y + 0.15, 1.2]]} />;
    })}
    {[-1.36, 1.36].map(x => <Box key={x} at={[x, 1.47, 1.21]} size={[0.12, 2.64, 0.11]} color={frame} />)}
    <Box at={[-1.35, 1.47, -1.13]} size={[0.12, 2.64, 0.19]} color={frame} />
    <Drum at={[-0.11, 0.29, 0.36]} r={0.54} h={0.17} color={steel} />
    <Drum at={[-0.11, 1.03, 0.36]} r={0.465} h={1.37} color={active === 'compressor' ? gold : black} />
    <mesh position={[-0.11, 1.7, 0.36]} scale={[0.46, 0.22, 0.46]}>
      <sphereGeometry args={[1, 24, 10]} /><meshStandardMaterial color={active === 'compressor' ? gold : black} />
    </mesh>
    <Ring at={[-0.11, 1.64, 0.36]} r={0.47} tube={0.035} rot={face} color={dark} />
    <Box at={[-0.11, 1.12, 0.822]} size={[0.38, 0.27, 0.025]} color={nickel} />
    <Bank transforms={marks(5).map(i => [[-0.11, 1.04 + i * 0.04, 0.84]])} size={[0.3, 0.014, 0.012]} color={dark} />
    <Pipe points={[[-0.02, 1.86, 0.4], [-0.02, 2.03, 0.4], [0.41, 2.32, 0.43], [0.66, 2.42, 1.16]]} r={0.06} />
    <Pipe points={[[-0.54, 0.68, 0.56], [-0.97, 0.76, 0.57], [-1.06, 1.32, 0.64], [-1.01, 2.19, 0.68]]} r={0.08} color={dark} />
    <Box at={[-0.93, 0.39, 1.03]} size={[0.74, 0.1, 0.49]} color={steel} />
    {[-1.11, -0.75].map((x, i) => <group key={x} position={[x, 0.61, 1.12]}>
      <Drum at={[0, 0, 0]} r={0.135} h={0.37} sides={6} color={active === 'ports' ? gold : brass} />
      <Drum at={[0, 0, 0.14]} r={0.09} h={0.24} rot={face} color={brass} />
      <Drum at={[0, 0, 0.26]} r={0.099} h={0.12} rot={face} color={i ? '#f35446' : '#1887ea'} sides={8} />
      <Drum at={[0, 0.2, 0]} r={0.11} h={0.12} sides={6} color={nickel} />
    </group>)}
    {pump ? <group position={[-0.51, 2.19, 1.05]}>
      <Drum at={[0, 0, 0]} rot={side} r={0.17} h={1.46} color={active === 'valve' ? gold : copper} />
      {[-0.43, 0, 0.43].map(x => <Pipe key={x} r={0.065} points={[[x, -0.1, 0], [x, -0.35, 0], [x, -0.47, -0.15], [x, -0.48, -0.63]]} />)}
      <Pipe r={0.055} points={[[0, 0.12, 0], [0, 0.34, 0], [0.3, 0.42, -0.05], [0.76, 0.42, -0.31]]} />
      <Box at={[-0.37, 0.17, 0.1]} size={[0.3, 0.33, 0.28]} color="#245cd6" round={0.035} />
      {[-0.66, 0.66].map(x => <Drum key={x} at={[x, 0, 0]} r={0.19} h={0.09} rot={side} color={brass} />)}
    </group> : <group position={[-0.93, 1.91, 0.97]}>
      <Box at={[0, 0, 0]} size={[0.78, 1.19, 0.09]} color={steel} />
      <Box at={[0, 0, 0.12]} size={[0.55, 0.75, 0.22]} color={active === 'contactor' ? gold : black} />
      <Box at={[0, 0, 0.25]} size={[0.37, 0.25, 0.1]} color={nickel} />
      {[-1, 1].map(sign => [-0.155, 0.155].map(x => <group key={x + sign} position={[x, sign * 0.28, 0.2]}>
        <Drum at={[0, 0, 0.065]} r={0.087} h={0.07} sides={6} rot={face} color={brass} />
        <Pipe r={0.033} color={x < 0 ? '#f34439' : '#1d3048'} points={[[0, 0, 0], [0, sign * 0.25, 0], [0.17, sign * 0.37, -0.05], [0.34, sign * 0.38, -0.42]]} />
      </group>))}
    </group>}
  </group>;
}

function Furnace({ active }: { active: string | null }) {
  return <>
    <Cabinet furnace active={active} />
    <Drum at={[-0.49, 4.22, -0.13]} r={0.29} h={0.56} color={steel} />
    <Drum at={[-0.49, 4.49, -0.13]} r={0.33} h={0.09} color={nickel} />
    <Drum at={[-0.49, 4.54, -0.13]} r={0.25} h={0.01} color={black} />
    <Box at={[0.16, 3.04, -0.58]} size={[2.07, 1.61, 0.22]} color={active === 'heat-exchanger' ? gold : '#475a68'} />
    {marks(4).map(i => <group key={i} position={[-0.71 + i * 0.49, 0, 0]}>
      <Pipe r={0.132} color={active === 'heat-exchanger' ? gold : nickel}
        points={[[0, 2.42, 0.1], [0, 2.45, -0.17], [0, 3.57, -0.2], [0, 3.64, -0.53]]} />
      <Drum at={[0, 2.42, 0.24]} rot={face} r={0.176} h={0.37} color={active === 'burners' ? gold : steel} />
      <Drum at={[0, 2.42, 0.46]} rot={face} r={0.128} h={0.09} color={black} />
      <Ring at={[0, 2.42, 0.51]} r={0.126} tube={0.019} color={brass} />
    </group>)}
    <Box at={[0, 2.15, 0.53]} size={[2.15, 0.17, 0.17]} color={active === 'gas-rail' ? gold : black} />
    <group position={[-1.24, 2.15, 0.53]}>
      <Box at={[0, 0, 0]} size={[0.36, 0.32, 0.3]} color={active === 'gas-valve' ? gold : brass} round={0.04} />
      <Drum at={[0, 0.24, 0]} r={0.11} h={0.12} color={dark} />
      <Box at={[0, 0.02, 0.19]} size={[0.16, 0.16, 0.06]} color={nickel} />
      <Pipe r={0.055} color={steel} points={[[-0.55, 0, 0], [-0.2, 0, 0]]} />
    </group>
    <group position={[-0.47, 3.24, 0.33]}>
      <Drum at={[0, 0.48, -0.19]} r={0.21} h={0.6} color={dark} />
      <Drum at={[0, 0, 0]} rot={face} r={0.5} h={0.36} color={active === 'inducer' ? gold : dark} />
      <Ring at={[0, 0, 0.21]} r={0.45} tube={0.046} color={steel} />
      <Drum at={[0, 0, 0.26]} rot={face} r={0.25} h={0.29} color={nickel} />
      <Drum at={[0, 0, 0.42]} rot={face} r={0.17} h={0.035} color={black} />
      <Bank transforms={marks(9).map(i => [[0, 0, 0.45], [0, 0, i * Math.PI / 9]])} size={[0.33, 0.017, 0.02]} color={steel} />
    </group>
    <group position={[0.93, 2.78, 0.55]}>
      <Box at={[0, 0, 0]} size={[0.15, 0.44, 0.17]} color={active === 'sensor' ? gold : '#fffcdb'} round={0.04} />
      <Pipe r={0.033} color={nickel} points={[[0, -0.16, 0], [0, -0.34, 0], [-0.13, -0.36, 0]]} />
      <Pipe r={0.022} color="#ff5537" points={[[0, 0.2, 0], [0, 0.45, 0], [0.21, 0.41, 0], [0.18, -0.92, 0.12], [0.08, -1.18, 0.15]]} />
    </group>
    <group position={[0.75, 1.26, 0.63]}>
      <Box at={[0, 0, 0]} size={[0.75, 1.07, 0.06]} color={active === 'board' ? gold : '#158863'} />
      <Bank size={[0.56, 0.012, 0.02]} color={brass} transforms={marks(12).map(i => [[0, -0.4 + i * 0.072, 0.04]])} />
      <Box at={[0, -0.23, 0.08]} size={[0.63, 0.16, 0.12]} color={nickel} />
      <Bank size={[0.044, 0.075, 0.05]} color={dark} transforms={marks(6).map(i => [[i * 0.1 - 0.25, -0.23, 0.15]])} />
      <Box at={[-0.16, 0.16, 0.09]} size={[0.24, 0.43, 0.11]} color={black} />
      {[0, 1].map(i => <Drum key={i} at={[0.17, 0.04 + i * 0.25, 0.14]} r={0.096} h={0.18} color={dark} rot={face} />)}
      {['#d7282c', '#f2bb2a', '#6cc3ff'].map((color, i) =>
        <Pipe key={color} r={0.024} color={color} points={[[i * 0.11 - 0.23, -0.31, 0.14], [i * 0.07 - 0.23, -0.5, 0.21], [-0.46, -0.56, 0], [-0.64, -0.34, -0.2]]} />)}
    </group>
  </>;
}

const furnacePoints: Part[] = [
  ['filter', 'Air filter', [-0.85, 0.33, 1.43]],
  ['blower', 'Blower wheel', [-0.75, 1.45, 0.84]],
  ['board', 'Control board', [0.96, 1.28, 0.92]],
  ['inducer', 'Draft inducer', [-0.86, 3.46, 0.88]],
  ['sensor', 'Flame sensor', [0.99, 2.59, 0.75]],
  ['burners', 'Burners', [0.02, 2.3, 0.9]],
  ['heat-exchanger', 'Heat exchanger', [-0.45, 3.3, 0.6]],
  ['gas-valve', 'Gas valve', [-1.32, 2.2, 0.85]],
  ['gas-rail', 'Gas manifold rail', [0.6, 2.05, 0.85]],
];

function points(system: System): Part[] {
  if (system === 'furnace') return furnacePoints;
  return [
    ['filter', 'Air filter', [-2.08, 0.32, 1.39]],
    ['blower', 'Blower wheel', [-2.14, 1.59, 0.87]],
    system === 'split' ? ['contactor', 'Contactor', [0.24, 2.22, 1.37]] :
      ['valve', 'Reversing valve', [1.12, 2.48, 1.31]],
    ['ports', 'Service ports', [0.72, 0.48, 1.47]],
    ['coil', 'Outdoor coil', [2.52, 1.53, 1.37]],
    ['compressor', 'Compressor', [1.33, 1.1, 1.0]],
    ['fan-motor', 'Fan motor', [1.44, 3.2, 0.8]],
    ['evaporator-coil', 'Evaporator A-coil', [-1.78, 3.3, 1.0]],
    ['drain-pan', 'Drain pan', [-1.1, 2.0, 1.05]],
  ];
}

function Assembly({ system, selected, onSelect, onPartInteract, identifiedPartIds, attachedPartIds, disabled }: Props) {
  const furnace = system === 'furnace';
  const { camera, size, invalidate, gl } = useThree();
  const orbit = useRef<ComponentRef<typeof OrbitControls>>(null);
  const zoom = Math.min(size.width / (furnace ? 4 : 7.55), size.height / 5.85);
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
  }, [camera, gl, invalidate, system, zoom]);

  return <>
    <hemisphereLight args={['#f0f8ff', '#9db5cd', 1.65]} />
    <directionalLight position={[-3, 6, 5]} intensity={2.2} />
    <directionalLight position={[6, 3, -3]} intensity={1.4} color="#7ddfff" />
    <group position={[0, -2.06, 0]}>
      <gridHelper args={[24, 48, '#2b465d', '#1d394e']} position={[0, -0.08, 0]} />
      <mesh position={[0, -0.04, 0]} rotation={[-half, 0, 0]} scale={[furnace ? 1.9 : 3.65, 1.72, 1]}>
        <circleGeometry args={[1, 64]} /><meshBasicMaterial color="#091c2b" />
      </mesh>
      {furnace ? <Furnace active={selected} /> : <>
        <group position={[-1.78, 0, 0]}><Cabinet furnace={false} active={selected} /><IndoorCoil active={selected} /></group>
        <group position={[1.44, 0, 0]}><Outdoor active={selected} pump={system === 'heatPump'} /></group>
        {[-0.16, 0.06].map((z, i) =>
          <Pipe key={z} r={i ? 0.053 : 0.092} color={i ? copper : '#41526b'}
            points={[[-0.78, 2.37 + z, z], [-0.52, 2.33 + z, z], [-0.37, 2.13 + z, z], [-0.37, 0.76, z], [-0.25, 0.52, z], [0.23, 0.54, z], [0.39 + i * 0.34, 0.61, 0.9]]} />)}
      </>}
      {points(system).map(([key, label, position], i) => {
        const isSelected = selected === key;
        const identified = identifiedPartIds?.includes(key) ?? false;
        const attached = attachedPartIds?.includes(key) ?? false;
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
          <Html key={key} position={position} center zIndexRange={[8, 1]}>
            <button type="button" title={title} aria-label={`Inspect ${label.toLowerCase()}`}
              data-part-id={key}
              data-identified={identified || undefined} data-attached={attached || undefined}
              aria-pressed={isSelected} disabled={disabled}
              onClick={() => { onSelect(key); onPartInteract?.(key); }}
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

export default function HvacEquipmentScene(props: Props) {
  return (
    <div data-hvac-scene={props.system} tabIndex={0} role="group"
      aria-label="3D equipment cutaway. Drag or use arrow keys to orbit. Pinch or use plus and minus to zoom. Home resets the view."
      style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden',
        isolation: 'isolate', background: 'radial-gradient(ellipse at center, #25475b 0%, #0d2133 80%)' }}>
      <Canvas orthographic camera={{ position: [3.1, 3.25, 11], near: 0.1, far: 60 }}
        dpr={[1, 1.6]} frameloop="demand" gl={{ antialias: true, alpha: true }}>
        <Assembly {...props} />
      </Canvas>
    </div>
  );
}
