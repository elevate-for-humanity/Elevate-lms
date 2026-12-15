'use client';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import { stationPosition, type LabEnvironment } from '@/lib/lms/immersive-lab.mjs';

type Vec = [number, number, number];
export type LabStation = { id: string; title: string; complete?: boolean };
type Props = { environment: LabEnvironment; stations: LabStation[]; active: string | null; onSelect: (id: string) => void };
function Block({ position, size, color }: { position: Vec; size: Vec; color: string }) {
  return <mesh position={position}><boxGeometry args={size}/><meshStandardMaterial color={color} roughness={0.78}/></mesh>;
}
function Furniture({ environment }: { environment: LabEnvironment }) {
  if (environment === 'retail') return <>
    <Block position={[0,0.6,0]} size={[2.65,1.2,0.9]} color="#43606b"/>
    <Block position={[0,1.26,0]} size={[2.8,0.12,1.0]} color="#cda478"/>
    {[-0.85,0,0.85].map(x=><Block key={x} position={[x,1.55,0]} size={[0.44,0.48,0.42]} color={x===0?'#db9d38':'#58a6a6'}/>)}
    <Block position={[0,0.08,0]} size={[3.1,0.12,1.4]} color="#e9e1cd"/>
  </>;
  return <>
    <Block position={[0,0.75,0]} size={[2.75,0.12,1.15]} color="#b9926a"/>
    {[-1.1,1.1].map(x=><Block key={x} position={[x,0.35,0]} size={[0.15,0.7,0.9]} color="#485568"/>)}
    <Block position={[0,1.1,-0.25]} size={[0.82,0.52,0.08]} color="#23384a"/>
    <Block position={[0,0.9,-0.25]} size={[0.12,0.2,0.3]} color="#73849a"/>
    <Block position={[0.82,0.85,0.15]} size={[0.48,0.05,0.36]} color="#eef0e5"/>
    <Block position={[0,0.42,1.0]} size={[0.65,0.16,0.6]} color="#496678"/>
    <Block position={[0,0.72,1.28]} size={[0.65,0.58,0.13]} color="#496678"/>
    {environment==='business'&&<Block position={[-0.92,0.87,-0.2]} size={[0.45,0.2,0.4]} color="#3c7c65"/>}
  </>;
}
export default function ImmersiveLabScene({environment,stations,active,onSelect}: Props) {
  const depth = Math.max(8, Math.ceil(stations.length/3)*3.8+1.5);
  const width = Math.max(6, Math.min(stations.length,3)*3.8);
  return <div className="h-80 w-full overflow-hidden rounded-xl bg-slate-100 sm:h-96" aria-hidden="true">
    <Canvas frameloop="demand" dpr={[1,1.5]} camera={{position:[8,10,12],fov:46}} fallback={<p>3D unavailable. Use the task buttons below.</p>}>
      <color attach="background" args={['#dce7ed']}/>
      <ambientLight intensity={1.4}/><directionalLight position={[6,12,4]} intensity={2}/>
      <Block position={[0,-0.15,0]} size={[width,0.3,depth]} color={environment==='retail'?'#ddd4c4':'#b8c9d3'}/>
      <Block position={[0,1,-depth/2]} size={[width,2,0.16]} color="#f4f1e8"/>
      <Block position={[-width/2,1,0]} size={[0.16,2,depth]} color="#e7eef0"/>
      {stations.map((station,index)=><group key={station.id} position={stationPosition(index,stations.length)}
        onClick={event=>{event.stopPropagation();onSelect(station.id);}}>
        <Block position={[0,0.035,0]} size={[3.1,0.07,2.65]} color={active===station.id?'#e4ac3e':station.complete?'#75aa8e':'#718a95'}/>
        <Furniture environment={environment}/>
        <mesh position={[0,1.95,0]}><sphereGeometry args={[0.20,16,12]}/><meshStandardMaterial color={active===station.id?'#f3b743':station.complete?'#238754':'#29668c'}/></mesh>
        <Html position={[0,2.4,0]} center style={{pointerEvents:'none'}}><span className="whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white">{index+1}. {station.title}</span></Html>
      </group>)}
      <OrbitControls makeDefault enableDamping={false} minDistance={4} maxDistance={32} maxPolarAngle={Math.PI/2.3}/>
    </Canvas>
  </div>;
}
