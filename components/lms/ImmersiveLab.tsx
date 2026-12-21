'use client';

import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { environmentTitles, selectedStation, type LabEnvironment } from '@/lib/lms/immersive-lab.mjs';
import type { LabStation } from './ImmersiveLabScene';

// Shared LMS components use React.lazy rather than next/dynamic. The scene
// remains unmounted during server rendering and until the learner opts in.
const Scene = lazy(() => import('./ImmersiveLabScene'));

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p role="status">3D is unavailable on this device. Continue using the task controls.</p>
      : this.props.children;
  }
}

type Props = {
  environment: LabEnvironment;
  stations: LabStation[];
  onSelect: (id: string, evidenceId?: string) => void;
  onAction?: (stationId: string, actionId: string) => void;
  // The caller owns the original task components and answers. Render the same
  // fields once, with the selected station visible in 3D mode.
  children?: (active: string | null) => ReactNode;
};

export default function ImmersiveLab({ environment, stations, onSelect, onAction, children }: Props) {
  const [open, setOpen] = useState(false);
  const [requested, setRequested] = useState<string | null>(null);
  const [pendingSelection, setPendingSelection] = useState<{ id: string; evidenceId?: string } | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; });
  const active = selectedStation(stations, requested);
  const station = stations.find(item => item.id === active);
  // Move keyboard focus in the same commit that makes the selected target
  // visible. Deferring this to requestAnimationFrame left a race: a fast
  // keyboard user (or the browser acceptance script) could focus another
  // control and press Enter before the frame fired, and the deferred
  // callback then stole focus back to the task section and swallowed the
  // keypress — the room focus toggle intermittently never engaged. A layout
  // effect runs before the browser processes further input, so the focus
  // move stays ordered with the selection that caused it.
  useLayoutEffect(() => {
    if (pendingSelection) onSelectRef.current(pendingSelection.id, pendingSelection.evidenceId);
  }, [pendingSelection]);
  function select(id: string, evidenceId?: string) {
    const target = stations.find(item => item.id === id);
    if (!target || (evidenceId && !target.evidence?.some(item => item.id === evidenceId))) return;
    setRequested(id);
    setPendingSelection({ id, evidenceId });
  }
  function act(stationId: string, actionId: string) {
    if (stationId !== active || !station?.actions?.some(action => action.id === actionId)) return;
    onAction?.(stationId, actionId);
  }
  return <>
    <section className="my-5 rounded-xl border border-slate-300 bg-white p-4" aria-label={environmentTitles[environment]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-bold text-slate-900">{environmentTitles[environment]}</h3>
        <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="min-h-12 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white">{open ? 'Close 3D workspace' : 'Explore in 3D'}</button>
      </div>
      {open && <div className="mt-3 space-y-3">
        <p className="text-sm text-slate-700">Rotate or zoom the workspace and select a station or its evidence. Work the selected task below, or close the workspace to view every task together. Answers stay in place.</p>
        {!!station?.actions?.length && <p role="status" className="text-sm text-slate-700">Choose a numbered tile in the room or the corresponding option below (counted from the top). {station.actions.some(action=>action.selected) ? `Choice ${station.actions.findIndex(action=>action.selected)+1} selected. Change it before checking your work.` : 'No choice selected.'}</p>}
        <SceneBoundary>
          <Suspense fallback={<p role="status">Loading virtual workspace…</p>}>
            <Scene environment={environment} stations={stations} active={active} onSelect={select} onAction={act}/>
          </Suspense>
        </SceneBoundary>
      </div>}
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Task stations">
        {stations.map((item, index) => <button key={item.id} type="button" aria-pressed={open && active === item.id} onClick={() => select(item.id)} className={`min-h-12 rounded-lg border px-3 py-2 text-sm font-semibold ${open && active === item.id ? 'border-slate-900 bg-slate-100' : 'border-slate-300'}`}>{index + 1}. {item.title}{item.complete ? ' — answered' : ''}</button>)}
      </div>
      {open && !!station?.evidence?.length && <div className="mt-3 flex flex-wrap gap-2" aria-label="Station evidence">
        {station.evidence.map((item,index) => <button key={item.id} type="button" onClick={() => select(station.id, item.id)} className="min-h-12 rounded-lg border border-slate-400 bg-slate-50 px-3 py-2 text-sm font-semibold">{index+1}. {item.title}</button>)}
      </div>}
    </section>
    {children?.(open ? active : null)}
  </>;
}
