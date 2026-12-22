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
// Original, low-polygon teaching props. These contextual objects are not a
// physical-procedure assessment: the authored inspection evidence and response
// controls remain the source of the scenario's facts, scoring and safety rules.
function Cylinder({ position, radius, height, color }: { position: Vec; radius: number; height: number; color: string }) {
  return <mesh position={position}><cylinderGeometry args={[radius,radius,height,16]}/><meshStandardMaterial color={color} roughness={0.75}/></mesh>;
}
function Mannequin({ barber=false }: { barber?:boolean }) {
  return <>
    <Cylinder position={[0,0.27,0]} radius={0.52} height={0.18} color={graphite}/>
    <Cylinder position={[0,0.63,0]} radius={0.1} height={0.62} color="#93a6ad"/>
    <Block position={[0,0.98,0]} size={[0.9,0.18,0.85]} color={barber?'#314c60':'#8d697b'}/>
    <Block position={[0,1.28,-0.32]} size={[0.9,0.68,0.14]} color={barber?'#314c60':'#8d697b'}/>
    <Cylinder position={[0,1.56,0]} radius={0.12} height={0.3} color="#c58c69"/>
    <mesh position={[0,1.92,0]} scale={[0.82,1,0.82]}><sphereGeometry args={[0.34,20,16]}/><meshStandardMaterial color="#d5a180"/></mesh>
    <mesh position={[0,2.12,-0.035]} scale={[1,0.5,1]}><sphereGeometry args={[0.29,20,12]}/><meshStandardMaterial color="#3c2e28"/></mesh>
    <Block position={[0.6,1.2,0]} size={[0.14,0.12,0.85]} color={graphite}/>
    <Block position={[-0.6,1.2,0]} size={[0.14,0.12,0.85]} color={graphite}/>
  </>;
}
function ToolTray({ nail=false,barber=false }: { nail?:boolean;barber?:boolean }) {
  return <Desk>
    <Block position={[-0.68,0.87,0]} size={[0.92,0.06,0.7]} color="#d7e8e4"/>
    <Block position={[0.62,0.87,0]} size={[0.92,0.06,0.7]} color="#b18f96"/>
    {/* Clean and used areas stay visually distinct; judgments use the supplied observations. */}
    <Block position={[-0.83,0.94,0.02]} size={[0.12,0.06,nail?0.46:0.57]} color={graphite}/>
    <Block position={[-0.52,0.94,0.02]} size={[barber?0.23:0.07,0.08,0.4]} color="#8499a2"/>
    <Cylinder position={[0.51,1.08,-0.08]} radius={0.12} height={0.35} color="#c9b889"/>
    <Cylinder position={[0.87,1.08,-0.08]} radius={0.12} height={0.35} color="#a7c9cd"/>
    <Block position={[0.69,1.28,-0.08]} size={[0.65,0.12,0.24]} color={graphite}/>
  </Desk>;
}
function TreatmentBed() {
  return <>
    <Block position={[0,0.68,0]} size={[1.18,0.18,2.05]} color="#d8ded4"/>
    <Block position={[0,0.84,-0.72]} size={[0.86,0.18,0.46]} color="#f5f2e8"/>
    <Block position={[0,0.81,0.23]} size={[1.12,0.08,1.1]} color="#9bc3c4"/>
    {[-0.4,0.4].map(x=><Block key={x} position={[x,0.31,0]} size={[0.13,0.62,1.6]} color={graphite}/>)}
    <Cylinder position={[1,0.85,-0.56]} radius={0.06} height={1.7} color={graphite}/>
    <mesh position={[0.78,1.62,-0.56]} rotation={[0.45,0,0]}><torusGeometry args={[0.23,0.05,10,20]}/><meshStandardMaterial color="#d3dbd8"/></mesh>
  </>;
}
function NailDesk() {
  return <Desk>
    <Block position={[0,0.89,0]} size={[0.72,0.09,0.5]} color="#f0e2d9"/>
    <Block position={[0.8,1.01,-0.13]} size={[0.48,0.33,0.48]} color="#c6d2d5"/>
    <Block position={[0.8,0.96,0.08]} size={[0.35,0.18,0.03]} color={graphite}/>
    <Cylinder position={[-0.78,1,-0.2]} radius={0.06} height={0.27} color="#ac6a80"/>
    <Cylinder position={[-0.54,1,-0.2]} radius={0.06} height={0.27} color="#c59167"/>
    <Block position={[0,0.99,0.05]} size={[0.31,0.09,0.28]} color="#d8aa8f"/>
    {[0,1,2,3].map(i=><Block key={i} position={[-0.12+i*0.08,0.99,-0.14]} size={[0.055,0.07,0.17+(i===1?0.04:0)]} color="#d8aa8f"/>)}
  </Desk>;
}
function ChemicalBench() {
  return <Desk>
    <Block position={[0,0.87,0]} size={[2.1,0.04,0.8]} color="#d8e2db"/>
    {[-0.72,-0.22,0.28].map((x,i)=><group key={x}>
      <Cylinder position={[x,1.12,-0.12]} radius={0.14} height={0.48} color={['#b6cfd5','#d1b880','#c69393'][i]}/>
      <Block position={[x,1.11,0.025]} size={[0.19,0.17,0.02]} color={paper}/>
      <Block position={[x,1.4,-0.12]} size={[0.18,0.08,0.18]} color={graphite}/>
    </group>)}
    <Document x={0.84} z={0.05}/>
  </Desk>;
}
function WeldingBench({ machine=false }: { machine?:boolean }) {
  return <>
    <Desk><Block position={[0,0.88,0]} size={[2.45,0.08,0.94]} color="#7a8990"/>
      {machine ? <>
        <Block position={[-0.64,1.15,-0.06]} size={[0.9,0.5,0.62]} color="#45657a"/>
        <Cylinder position={[-0.82,1.17,0.28]} radius={0.08} height={0.05} color={graphite}/>
        <Block position={[0.58,0.98,0.15]} size={[0.58,0.12,0.16]} color={graphite}/>
      </> : <>
        <Block position={[0,0.95,0]} size={[1.15,0.08,0.62]} color="#8b969d"/>
        <Block position={[0,1,-0.03]} size={[0.95,0.06,0.05]} color="#586d7b"/>
        <Block position={[-0.81,0.99,0.15]} size={[0.12,0.17,0.33]} color="#3c555f"/>
        <Block position={[0.81,0.99,0.15]} size={[0.12,0.17,0.33]} color="#3c555f"/>
      </>}
    </Desk>
  </>;
}
function Furniture({ model }: { model: StationModel }) {
  switch(model) {
    case 'salon-chair': return <Mannequin/>;
    case 'barber-chair': return <Mannequin barber/>;
    case 'salon-tools': return <ToolTray/>;
    case 'barber-tools': return <ToolTray barber/>;
    case 'nail-tools': return <ToolTray nail/>;
    case 'treatment-tools': return <><ToolTray/><Cylinder position={[1.08,1.28,-0.15]} radius={0.22} height={0.48} color="#d3c5b0"/></>;
    case 'color-bench': return <Desk><Cylinder position={[-0.65,0.98,0]} radius={0.24} height={0.22} color="#856a91"/><Cylinder position={[0.1,1.1,-0.1]} radius={0.13} height={0.45} color="#c8d5d6"/><Document x={0.77}/><Block position={[-0.62,1.12,0]} size={[0.07,0.03,0.56]} color={graphite}/></Desk>;
    case 'treatment-bed': return <TreatmentBed/>;
    case 'nail-desk': return <NailDesk/>;
    case 'clinic-records': return <Desk><Monitor x={-0.63}/><Document x={0.58} color="#cddde5"/><Block position={[1.04,1.02,-0.27]} size={[0.42,0.34,0.38]} color={teal}/><Block position={[1.04,1.23,-0.27]} size={[0.47,0.08,0.41]} color={graphite}/></Desk>;
    case 'secure-terminal': return <Desk><Monitor/><Block position={[0.94,1,-0.1]} size={[0.38,0.32,0.4]} color={graphite}/><Block position={[0.94,1.04,0.11]} size={[0.08,0.09,0.02]} color="#b5a577"/><Document x={-0.92}/></Desk>;
    case 'hazard-storage': return <><Shelves receiving/><Block position={[-1.03,0.13,1.04]} size={[0.75,0.16,0.6]} color="#c69873"/><Block position={[0.72,0.17,0.91]} size={[0.57,0.29,0.4]} color="#d8b651"/><Block position={[0,0.06,0.8]} size={[1.15,0.025,0.04]} color={graphite}/></>;
    case 'safety-board': return <Desk><Board color="#e7dcb4"/><Document x={-0.7}/><Document x={0.7}/></Desk>;
    case 'chemical-bench': return <ChemicalBench/>;
    case 'ppe-rack': return <><Board color="#d5e1df"/><Block position={[-0.65,0.78,0]} size={[0.56,0.7,0.14]} color="#bda46a"/><mesh position={[0.65,1.13,0]}><sphereGeometry args={[0.28,16,10,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#d8b24d"/></mesh><Block position={[0.65,0.79,0]} size={[0.45,0.12,0.23]} color={graphite}/></>;
    case 'guarded-machine': return <Desk><Block position={[0,1.08,0]} size={[0.96,0.46,0.7]} color="#648783"/><Block position={[0.32,1.49,-0.21]} size={[0.15,0.46,0.17]} color={graphite}/><Block position={[0.13,1.73,-0.21]} size={[0.55,0.12,0.25]} color={graphite}/><Block position={[0,1.29,0.16]} size={[0.63,0.08,0.35]} color="#c2cacc"/></Desk>;
    case 'welding-booth': return <><Block position={[0,1.05,-0.8]} size={[2.5,2.1,0.1]} color="#8b625b"/><Block position={[-1.2,1.05,0]} size={[0.1,2.1,1.6]} color="#8b625b"/><WeldingBench/><Block position={[0.9,1.68,-0.65]} size={[0.38,0.38,0.38]} color={graphite}/></>;
    case 'welding-machine': return <WeldingBench machine/>;
    case 'weld-coupon': return <WeldingBench/>;
    case 'ai-terminal': return <Desk><Monitor x={-0.62}/><Block position={[0.76,1.2,-0.2]} size={[0.59,0.7,0.5]} color={graphite}/>{[0.96,1.15,1.34].map(y=><Block key={y} position={[0.76,y,0.06]} size={[0.42,0.07,0.02]} color="#7eb7b1"/>)}<Document x={0.75} z={0.34}/></Desk>;
    case 'verification-board': return <Desk><Board color="#d5ddeb"/><Monitor x={-0.75}/><Document x={0.8}/></Desk>;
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
  const warmRoom = ['retail','salon','barbershop','household'].includes(environment);
  const industrialRoom = ['workshop','welding'].includes(environment);
  return <div className="space-y-2">
    <button type="button" aria-pressed={focus} disabled={activeIndex < 0} onClick={() => setFocus(value => !value)}
      className="min-h-12 rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm font-semibold">{focus?'Show entire room':'Focus selected station'}</button>
    <div className="h-80 w-full overflow-hidden rounded-xl bg-slate-100 sm:h-96">
    <Canvas frameloop="demand" dpr={[1,1.5]} camera={{ position:[8,10,12],fov:46 }} fallback={<p role="status">3D unavailable. Use the task buttons below.</p>}>
      <ContextGuard onLost={() => setLost(true)}/>
      <color attach="background" args={['#dce7ed']}/>
      <ambientLight intensity={1.4}/><directionalLight position={[6,12,4]} intensity={2}/>
      <Block position={[0,-0.15,0]} size={[width,0.3,depth]} color={industrialRoom?'#9ba8af':warmRoom?'#ddd4c4':'#b8c9d3'}/>
      <Block position={[0,1,-depth/2]} size={[width,2,0.16]} color={industrialRoom?'#bcc7cb':warmRoom?'#f4e8d6':'#f4f1e8'}/>
      <Block position={[-width/2,1,0]} size={[0.16,2,depth]} color="#e7eef0"/>
      {stations.map((station,index)=><group key={station.id} position={stationPosition(index,stations.length)}
        onClick={event=>{event.stopPropagation();if(event.delta<5)onSelect(station.id);}}>
        <Block position={[0,0.035,0]} size={[3.1,0.07,2.65]} color={active===station.id?'#e4ac3e':station.complete?'#75aa8e':'#718a95'}/>
        <group name={`teaching-prop:${station.model}`}><Furniture model={station.model}/></group>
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
