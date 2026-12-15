'use client';
import dynamic from 'next/dynamic';
import { Component, useState, type ReactNode } from 'react';
import { environmentTitles, type LabEnvironment } from '@/lib/lms/immersive-lab.mjs';
import type { LabStation } from './ImmersiveLabScene';
const Scene = dynamic(()=>import('./ImmersiveLabScene'), {ssr:false,loading:()=> <p role="status">Loading virtual workspace…</p>});
class SceneBoundary extends Component<{children: ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<p role="status">3D is unavailable on this device. Continue using the task controls.</p>:this.props.children;}
}
export default function ImmersiveLab({environment,stations,onSelect}: {environment:LabEnvironment;stations:LabStation[];onSelect:(id:string)=>void}) {
  const [open,setOpen]=useState(false);
  const [active,setActive]=useState<string|null>(null);
  function select(id:string){if(!stations.some(station=>station.id===id))return;setActive(id);onSelect(id);}
  return <section className="my-5 rounded-xl border border-slate-300 bg-white p-4" aria-label={environmentTitles[environment]}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-bold text-slate-900">{environmentTitles[environment]}</h3>
      <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="min-h-12 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white">{open?'Close 3D workspace':'Explore in 3D'}</button>
    </div>
    {open&&<div className="mt-3 space-y-3"><p className="text-sm text-slate-700">Rotate or zoom the workspace and choose a station. The task opens below; your existing answers stay in place.</p><SceneBoundary><Scene environment={environment} stations={stations} active={active} onSelect={select}/></SceneBoundary></div>}
    <div className="mt-3 flex flex-wrap gap-2" aria-label="Task stations">{stations.map((station,index)=><button key={station.id} type="button" aria-pressed={active===station.id} onClick={()=>select(station.id)} className={`min-h-12 rounded-lg border px-3 py-2 text-sm font-semibold ${active===station.id?'border-slate-900 bg-slate-100':'border-slate-300'}`}>{index+1}. {station.title}{station.complete?' — answered':''}</button>)}</div>
  </section>;
}
