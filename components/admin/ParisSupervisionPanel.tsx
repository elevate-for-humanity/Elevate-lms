'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {hasCertifiedRepair} from '@/lib/ai/runtime/repair-certification.mjs';

type RepairReceipt = {
  id:string;
  status:string;
  source_job_id?:string|null;
  workflow_run_id:number|null;
  release_sha:string|null;
  error_code:string|null;
  verification?:{
    symptom?:string;
    resumedJobId?:string;
    tests?:string;
    deployments?:string;
    exactRuntimeSha?:boolean;
    runtimeVerifiedAt?:string;
    auditCloseout?:{verifiedRepair?:boolean;disposition?:string};
    courseExecution?:{state:string;reason?:string};
  }|null;
};

function repairReceiptLabel(repair:RepairReceipt):string {
  if(repair.status!=='verified')return repair.status;
  if(repair.verification?.auditCloseout?.verifiedRepair===false)return 'Historical closeout · not certified';
  return hasCertifiedRepair(repair) ? 'Certified repair receipt' : 'Recorded verified · acceptance unverified';
}

type ReservedProof = {repairId:string;attempt:number;revision:number;pending:boolean};

type Snapshot = {
  observedAt:string;
  events:Array<{id:string;operation:string;status:string;created_at:string;next_action:string|null}>;
  codeRepair?:{available:boolean;policy:{enabled:boolean;max_daily_repairs?:number|'Infinity'|null}|null;repairs:RepairReceipt[];reservedProof?:ReservedProof|null;proofUnavailable?:boolean};
  courses:Array<{id:string;status:string;heartbeat_at:string|null;lease_owner:string|null;lease_expires_at:string|null;monitor:{state?:string}}>;
};

/**
 * A 200 response can still contain an unrelated API payload. Reject incomplete
 * supervision snapshots rather than crashing the entire course-building panel
 * or misreporting missing observations as healthy.
 */
function parseSnapshot(value: unknown): Snapshot {
  const invalid = () => new Error('Invalid PARIS supervision response.');
  if (!value || typeof value !== 'object') throw invalid();
  const data = value as Partial<Snapshot>;
  if (
    typeof data.observedAt !== 'string' ||
    !Number.isFinite(Date.parse(data.observedAt)) ||
    !Array.isArray(data.events) ||
    !data.events.every(event =>
      event && typeof event.id === 'string' &&
      typeof event.operation === 'string' &&
      typeof event.status === 'string' &&
      typeof event.created_at === 'string'
    ) ||
    !Array.isArray(data.courses) ||
    !data.courses.every(job => job && typeof job.id === 'string' && typeof job.status === 'string') ||
    (data.codeRepair !== undefined &&
      (!data.codeRepair ||
        !Array.isArray(data.codeRepair.repairs) ||
        !data.codeRepair.repairs.every(repair => repair && typeof repair.id === 'string' && typeof repair.status === 'string')))
  ) throw invalid();
  return data as Snapshot;
}

export default function ParisSupervisionPanel({buildId,active=true}:{buildId?:string;active?:boolean}) {
  const requestVersion=useRef(0);
  const panel=useRef<HTMLElement>(null);
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const [authorizing,setAuthorizing]=useState(false);
  const [proofMessage,setProofMessage]=useState('');
  const refresh=useCallback(async()=>{
    const version=++requestVersion.current;
    setLoading(true);
    try {
      const response=await fetch('/api/paris/supervision'+(buildId?'?buildId='+encodeURIComponent(buildId):''),{cache:'no-store'});
      if(!response.ok) throw new Error(`Supervision records unavailable (HTTP ${response.status}).`);
      const data=parseSnapshot(await response.json());
      if(version===requestVersion.current){setSnapshot(data);setError('');}
    } catch(e) {if(version===requestVersion.current)setError(e instanceof Error?e.message:'Supervision records unavailable.');}
    finally {if(version===requestVersion.current)setLoading(false);}
  },[buildId]);
  const authorizeProof=async (proof:ReservedProof)=>{
    setAuthorizing(true);
    try {
      const response=await fetch('/api/paris/supervision',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'authorize-final-proof',repairId:proof.repairId,attempt:proof.attempt,revision:proof.revision})});
      if(!response.ok)throw new Error(response.status===409?'The proof changed. Refresh before trying again.':'The authorization could not be confirmed.');
      setProofMessage('Authorized. The signed repair worker will check readiness before attempting the repair.');
    }catch(err){setProofMessage(err instanceof Error?err.message:'Authorization unavailable.');}
    finally{await refresh();setAuthorizing(false);}
  };
  const proof=snapshot?.codeRepair?.reservedProof;
  useEffect(()=>{
    if(!active)return;
    setSnapshot(null);void refresh();
    const timer=setInterval(()=>{if(document.visibilityState==='visible' && panel.current?.getClientRects().length)void refresh();},30000);
    return ()=>{clearInterval(timer);requestVersion.current++;};
  },[refresh,active]);
  const failures=snapshot?.events.filter(event=>['failed','blocked','approval_required'].includes(event.status)) ?? [];
  return <section ref={panel} className="mb-4 rounded-2xl border border-slate-300 bg-white p-5 text-slate-950" aria-label="PARIS supervision">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-bold">PARIS</h1>
        <p className="text-sm text-slate-700">Admissions, learning, production, operations, and compliance in one AI.</p></div>
      <button type="button" disabled={loading} onClick={()=>void refresh()} className="rounded-lg border border-slate-400 px-4 py-2 text-sm font-semibold disabled:opacity-50">{loading?'Checking…':'Refresh supervision'}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-800">{error} Previous results may be out of date.</p>}
    {snapshot && <div className="mt-3 text-sm">
      <p>Checked {new Date(snapshot.observedAt).toLocaleString()}. {snapshot.courses.filter(job=>job.status==='running' && job.lease_owner && Date.parse(job.lease_expires_at??'')>Date.now() && job.heartbeat_at && Date.now()-Date.parse(job.heartbeat_at)>=0 && Date.now()-Date.parse(job.heartbeat_at)<90_000).length} course workers with a fresh heartbeat.</p>
      <p className="mt-1 text-slate-700">{snapshot.events.length} recent execution observations; {failures.length} failure or approval observations. These are historical records, not a claim of current service health.</p>
      {snapshot.codeRepair && <div className="mt-3 rounded-lg border border-slate-300 p-3">
        <h2 className="font-bold">Code repair autopilot</h2>
        <p>{!snapshot.codeRepair.available ? 'Repair records unavailable.' : snapshot.codeRepair.policy?.enabled ? 'Enabled · One repair at a time.' : 'Paused.'}</p>
        <p>Diagnose → patch → independent tests → main → deployment verification. Course repairs remain in verification until the correlated course execution passes quality checks and publication.</p>
        {snapshot.codeRepair.proofUnavailable && <p role="status">Reserved proof status is unavailable. Refresh supervision to check again.</p>}
        {proof && !snapshot.codeRepair.proofUnavailable && <div className="mt-3"><p>Business Admin video queue repair · final attempt 3 of 3</p>
          {proof.pending?<p>Awaiting the signed worker's readiness checks.</p>:
            <button type="button" className="mt-1 rounded-lg border px-3 py-2 font-semibold" disabled={authorizing}
              onClick={()=>void authorizeProof(proof)}>Authorize final repair attempt</button>}</div>}
        {proofMessage && <p role="status">{proofMessage}</p>}
        {snapshot.codeRepair.repairs.slice(0,5).map(repair=><p key={repair.id} className="mt-2"><strong>{repairReceiptLabel(repair)}</strong>{repair.error_code ? ` · ${repair.error_code}` : ''}{repair.status==='verified' && <span className="block text-slate-700">Recorded ledger status: verified. {repair.verification?.auditCloseout?.verifiedRepair===false ? 'This closeout did not certify a repair.' : 'Certification requires independent tests, deployment and exact runtime evidence.'}</span>}{repair.verification?.symptom && <span className="block text-slate-700">{repair.verification.symptom}</span>}{repair.workflow_run_id && <> · <a className="underline" href={`https://github.com/elevate-for-humanity/Elevate-lms/actions/runs/${repair.workflow_run_id}`} target="_blank" rel="noreferrer">Execution log</a></>}</p>)}
      </div>}
      {failures.length>0 && <details className="mt-3"><summary className="cursor-pointer font-semibold">Review recent failures and next actions</summary>
        <ul className="mt-2 space-y-2">{failures.slice(0,10).map(event=><li key={event.id} className="rounded-lg bg-amber-50 p-3"><strong>{event.operation}</strong> · {event.status}<p>{event.next_action}</p><time>{new Date(event.created_at).toLocaleString()}</time></li>)}</ul>
      </details>}
    </div>}
  </section>;
}
