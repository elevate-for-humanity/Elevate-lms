'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import type { Vector3 } from 'three';
import { canRenderWorkspace, stationPosition, workspaceCameraDistance, type LabEnvironment, type StationModel } from '@/lib/lms/immersive-lab.mjs';

type Vec = [number, number, number];
export type LabStation = {
  id: string;
  title: string;
  complete?: boolean;
  model: StationModel;
  evidence?: { id: string; title: string }[];
  actions?: { id: string; selected: boolean }[];
};
type Props = { environment: LabEnvironment; stations: LabStation[]; active: string | null; onSelect: (id: string, evidenceId?: string) => void; onAction?: (stationId: string, actionId: string) => void };
const wood = '#b68e64', graphite = '#344654', paper = '#f4f1e8', teal = '#3c8186';

function Block({ position, size, color }: { position: Vec; size: Vec; color: string }) {
  return <mesh position={position}><boxGeometry args={size}/><meshStandardMaterial color={color} roughness={0.8}/></mesh>;
}
function Desk({children}: {children: ReactNode}) {
  return <>
    <Block position={[0,0.77,0]} size={[2.75,0.12,1.15]} color={wood}/>
    {[-1.1,1.1].map(x => <Block key={x} position={[x,0.35,0]} size={[0.14,0.7,0.95]} color={graphite}/>)}
    <Block position={[0,0.42,0.99]} size={[0.62,0.16,0.6]} color={teal}/>
    <Block position={[0,0.72,1.25]} size={[0.62,0.55,0.12]} color={teal}/>
    {children}
  </>;
}
function Monitor({x=0}: {x?:number}) {
  return <>
    <Block position={[x,1.13,-0.34]} size={[0.86,0.53,0.09]} color={graphite}/>
    <Block position={[x,1.13,-0.285]} size={[0.72,0.40,0.02]} color="#b3d8d8"/>
    <Block position={[x,0.89,-0.34]} size={[0.13,0.24,0.24]} color="#708096"/>
    <Block position={[x,0.85,0.12]} size={[0.68,0.04,0.26]} color="#536779"/>
  </>;
}
function Document({x=0,z=0.12,color=paper}: {x?:number;z?:number;color?:string}) {
  return <>
    <Block position={[x,0.865,z]} size={[0.48,0.04,0.36]} color={color}/>
    <Block position={[x,0.89,z-0.1]} size={[0.32,0.01,0.04]} color="#6c8997"/>
    <Block position={[x,0.89,z+0.01]} size={[0.28,0.01,0.025]} color="#9aabb0"/>
  </>;
}
function Shelves({receiving=false}: {receiving?:boolean}) {
  return <>
    {[-1.25,1.25].map(x=><Block key={x} position={[x,0.9,-0.05]} size={[0.12,1.8,0.85]} color={graphite}/>)}
    {[0.15,0.72,1.28].map((y,row)=><group key={y}>
      <Block position={[0,y,-0.05]} size={[2.6,0.1,0.85]} color={wood}/>
      {[-0.85,0,0.85].map((x,col)=><Block key={x} position={[x,y+0.27,-0.05]} size={[0.55,0.43,0.56]} color={receiving?'#c5a175':['#397d83','#d1a458','#a7777c'][(row+col)%3]}/>)}
    </group>)}
  </>;
}
function Counter({service=false}: {service?:boolean}) {
  return <>
    <Block position={[0,0.55,0]} size={[2.7,1.1,0.95]} color={teal}/>
    <Block position={[0,1.13,0]} size={[2.8,0.12,1.05]} color={wood}/>
    <Block position={[-0.78,1.42,-0.2]} size={[0.65,0.45,0.11]} color={graphite}/>
    <Block position={[-0.78,1.42,-0.13]} size={[0.55,0.35,0.025]} color="#b6d6d9"/>
    <Block position={[-0.78,1.23,0.12]} size={[0.60,0.10,0.35]} color={graphite}/>
    <Block position={[0.38,1.24,0.12]} size={[0.46,0.13,0.48]} color={service?paper:'#8a9ba1'}/>
    {service ? <Block position={[1.05,1.35,-0.1]} size={[0.19,0.35,0.19]} color="#b9a776"/>
      : <Block position={[0.98,1.37,-0.15]} size={[0.42,0.38,0.48]} color="#d6a455"/>}
  </>;
}
function Board({color=paper}: {color?:string}) {
  return <>
    <Block position={[0,1.5,-0.66]} size={[2.45,1.0,0.12]} color={graphite}/>
    <Block position={[0,1.5,-0.585]} size={[2.28,0.86,0.025]} color={color}/>
    {[-0.68,0,0.68].map((x,index)=><group key={x}>
      <Block position={[x,1.74,-0.56]} size={[0.48,0.08,0.02]} color={['#328085','#b98c47','#838ca6'][index]}/>
      <Block position={[x,1.46,-0.56]} size={[0.46,0.13,0.02]} color="#c8cfce"/>
      <Block position={[x,1.22,-0.56]} size={[0.46,0.13,0.02]} color="#c8cfce"/>
    </group>)}
  </>;
}
function Furniture({ model }: { model: StationModel }) {
  switch(model) {
    case 'receiving': return <><Shelves receiving/><Block position={[0,0.22,0.8]} size={[1.18,0.4,0.72]} color="#c3a176"/></>;
    case 'display': return <Shelves/>;
    case 'checkout': return <Counter/>;
    case 'service': return <Counter service/>;
    case 'safety': return <><Shelves receiving/><Block position={[0.8,0.2,0.95]} size={[0.68,0.4,0.65]} color="#e0b454"/><Block position={[-0.8,0.22,0.85]} size={[0.5,0.44,0.6]} color="#9aafb5"/></>;
    case 'archive': return <><Shelves/><Block position={[0.88,0.27,0.85]} size={[0.85,0.48,0.62]} color={teal}/></>;
    case 'invoice': return <Desk><Monitor x={-0.66}/><Document x={0.58}/><Document x={1.04} z={-0.24}/></Desk>;
    case 'bank': return <Desk><Monitor/><Document x={-0.91}/><Document x={0.87}/></Desk>;
    case 'ledger': return <Desk><Monitor/><Document x={0.87}/><Block position={[-0.92,0.89,0]} size={[0.35,0.1,0.43]} color={graphite}/></Desk>;
    case 'payroll': return <Desk><Monitor x={-0.82}/><Document x={0.45} color="#d4e5df"/><Document x={1.04} z={-0.24}/><Block position={[0.88,0.88,0.25]} size={[0.32,0.09,0.38]} color={graphite}/></Desk>;
    case 'staff': return <Desk><Board/><Document x={-0.72}/><Document x={0.72}/></Desk>;
    case 'marketing': return <Desk><Board color="#dce8df"/><Document x={0.7}/></Desk>;
    case 'budget': return <Desk><Board/><Block position={[0.82,0.89,0.05]} size={[0.36,0.1,0.45]} color={graphite}/><Document x={-0.8}/></Desk>;
    default: return <Desk><Board/><Document x={0}/></Desk>;
  }
}

function ContextGuard({ onLost }: { onLost: () => void }) {
  const canvas = useThree(state => state.gl.domElement);
  useEffect(() => {
    canvas.addEventListener('webglcontextlost',onLost);
    return () => canvas.removeEventListener('webglcontextlost',onLost);
  }, [canvas,onLost]);
  return null;
}

// Changing viewport dimensions refits the entire room instead of cropping
// outer stations. A station close-up exposes its real mesh interaction targets.
function FitCamera({ width, depth, focus, x, z }: { width: number; depth: number; focus: boolean; x: number; z: number }) {
  const { camera, size, controls, invalidate } = useThree();
  useEffect(() => {
    if (!controls || size.width <= 0 || size.height <= 0 || !('target' in controls)) return;
    const orbit = controls as unknown as { target: Vector3; update: () => void; maxDistance: number };
    const distance = workspaceCameraDistance(focus ? 3.3 : width, focus ? 3.8 : depth, size.width / size.height);
    const direction = focus ? [0.12, 0.58, 1] : [8, 10, 12];
    const length = Math.hypot(...direction);
    orbit.target.set(focus ? x : 0, 1.1, focus ? z : 0);
    orbit.maxDistance = Math.max(32, distance * 1.5);
    camera.position.set(orbit.target.x + distance * direction[0] / length, orbit.target.y + distance * direction[1] / length, orbit.target.z + distance * direction[2] / length);
    camera.lookAt(orbit.target);
    orbit.update();
    invalidate();
  }, [camera, size.width, size.height, controls, invalidate, width, depth, focus, x, z]);
  return null;
}

export default function ImmersiveLabScene({ environment, stations, active, onSelect, onAction }: Props) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [lost, setLost] = useState(false);
  const [focus, setFocus] = useState(false);
  useEffect(() => { setAvailable(canRenderWorkspace()); }, []);
  const depth = Math.max(8, Math.ceil(stations.length / 3) * 3.8 + 1.5);
  const width = Math.max(6, Math.min(stations.length, 3) * 3.8);
  // The status is a sibling of the actual canvas, not its hidden fallback
  // child. Browsers with disabled or exhausted WebGL keep all task controls.
  if (available === null) return <p role="status">Checking 3D support…</p>;
  if (!available) return <p role="status">3D is unavailable on this device. Continue using the task controls below.</p>;
  if (lost) return <p role="status">The 3D connection was lost. Continue using the task controls below.</p>;
  const activeIndex = stations.findIndex(station => station.id === active);
  const [x,,z] = activeIndex >= 0 && focus ? stationPosition(activeIndex, stations.length) : [0,0,0];
  return <div className="space-y-2">
    <button type="button" aria-pressed={focus} disabled={activeIndex < 0} onClick={() => setFocus(value => !value)}
      className="min-h-12 rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm font-semibold">{focus?'Show entire room':'Focus selected station'}</button>
    <div className="h-80 w-full overflow-hidden rounded-xl bg-slate-100 sm:h-96">
    <Canvas frameloop="demand" dpr={[1,1.5]} camera={{ position:[8,10,12],fov:46 }} fallback={<p role="status">3D unavailable. Use the task buttons below.</p>}>
      <ContextGuard onLost={() => setLost(true)}/>
      <color attach="background" args={['#dce7ed']}/>
      <ambientLight intensity={1.4}/><directionalLight position={[6,12,4]} intensity={2}/>
      <Block position={[0,-0.15,0]} size={[width,0.3,depth]} color={environment==='retail'?'#ddd4c4':'#b8c9d3'}/>
      <Block position={[0,1,-depth/2]} size={[width,2,0.16]} color={environment==='retail'?'#f4e8d6':'#f4f1e8'}/>
      <Block position={[-width/2,1,0]} size={[0.16,2,depth]} color="#e7eef0"/>
      {stations.map((station,index)=><group key={station.id} position={stationPosition(index,stations.length)}
        onClick={event=>{event.stopPropagation();if(event.delta<5)onSelect(station.id);}}>
        <Block position={[0,0.035,0]} size={[3.1,0.07,2.65]} color={active===station.id?'#e4ac3e':station.complete?'#75aa8e':'#718a95'}/>
        <Furniture model={station.model}/>
        <mesh position={[0,1.95,0]}><sphereGeometry args={[0.18,12,8]}/><meshStandardMaterial color={active===station.id?'#f3b743':station.complete?'#238754':'#29668c'}/></mesh>
        <Html position={[0,2.4,0]} center wrapperClass="pointer-events-none" style={{pointerEvents:'none'}}><span data-immersive-station={station.id} aria-hidden="true" className="max-w-48 rounded bg-slate-900 px-2 py-1 text-center text-xs font-medium text-white">{index+1}. {station.title}</span></Html>
        {active===station.id && station.actions?.map((action,i,actions)=><group key={action.id} position={[(i-(actions.length-1)/2)*0.68,1.9,1.28]} onClick={event=>{event.stopPropagation();if(event.delta<5)onAction?.(station.id,action.id);}}>
          <Block position={[0,0,0]} size={[0.62,0.38,0.36]} color={action.selected?'#286879':'#f2ead7'}/>
          <Html position={[0,0,0]} center wrapperClass="pointer-events-none" style={{pointerEvents:'none'}}><span data-immersive-choice={action.id} aria-hidden="true" className="rounded bg-slate-900 px-1 text-xs text-white">{i+1}</span></Html>
        </group>)}
        {active===station.id && station.evidence?.map((item,i,items)=><group key={item.id} position={[(i-(items.length-1)/2)*0.53,1.42,1.46]} onClick={event=>{event.stopPropagation();if(event.delta<5)onSelect(station.id,item.id);}}>
          <Block position={[0,0,0]} size={[0.38,0.28,0.38]} color={paper}/>
          <Html position={[0,0,0]} center wrapperClass="pointer-events-none" style={{pointerEvents:'none'}}><span data-immersive-evidence={item.id} aria-hidden="true" className="rounded bg-slate-900 px-1 text-xs text-white">{i+1}</span></Html>
        </group>)}
      </group>)}
      <OrbitControls makeDefault enableDamping={false} minDistance={3} maxDistance={64} maxPolarAngle={Math.PI/2.3}/>
      <FitCamera width={width} depth={depth} focus={focus} x={x} z={z}/>
    </Canvas>
    </div>
  </div>;
}
