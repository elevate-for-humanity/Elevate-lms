'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {INVICTA_PLAY_HEADER,INVICTA_PLAY_HEADER_VALUE} from '@/lib/invicta/play-distribution';
import {PlayDeleteAccountForm,PlayPrivacyLinks,PlayReportButton} from './PlayAccountActions';
import {PlayBillingPanel} from './PlayBillingPanel';

type Activity={access:boolean;creditBalance:number|null;playActionsEnabled?:boolean;runs:Array<{id:string;goal:string;status:string;createdAt:string;workspaceCommit?:string|null;review?:{decision:string;at:string}|null}>;messages:Array<{id:string;body:string;created_at:string}>};
const header={[INVICTA_PLAY_HEADER]:INVICTA_PLAY_HEADER_VALUE};
/** Dedicated Android surface: sealed against commerce — no imports of
 * web Hub, cart, checkout, upgrade, credit-pack or sales components, and
 * no purchase or upgrade link is rendered here. The product-use actions
 * (review, re-run, job-finished notifications, the Studio link) render
 * only when the server reports INVICTA_PLAY_ACTIONS on; until Google
 * decides on the submitted app the surface is activity-only, exactly as
 * submitted (owner ruling, Dec 27, 2026, 06:16 ET). The Plans tab is
 * one of those actions: Google Play Billing subscriptions (owner
 * ruling, Dec 27, 2026, 06:12 ET), rendered under the same switch and
 * verified server-side against Google before anything is granted. */
export function PlayConsumptionApp({email}:{email:string}){
  const [data,setData]=useState<Activity|null>(null),[status,setStatus]=useState(''),[pending,setPending]=useState(false);
  const [tab,setTab]=useState<'activity'|'messages'|'plans'|'account'>('activity');
  const stableRequest=useRef<string|null>(null);
  const load=useCallback(async()=>{
    try{
      const r=await fetch('/api/apps/invicta/play',{headers:header,cache:'no-store'});
      const v=await r.json();
      if(!r.ok)throw Error(v.error||'Activity unavailable.');
      setData(v);setStatus(previous=>previous.startsWith('Workspace verification recorded')?previous:'');
    }catch(cause){setStatus(cause instanceof Error?cause.message:'Activity unavailable.');}
  },[]);
  useEffect(()=>{void load();const timer=setInterval(()=>void load(),10000);return()=>clearInterval(timer)},[load]);
  const [actionRunId,setActionRunId]=useState<string|null>(null);
  async function runAction(runId:string,action:'approve'|'reject'|'rerun'){
    if(actionRunId)return;
    setActionRunId(runId);setStatus('');
    try{
      const r=await fetch(`/api/apps/invicta/play/runs/${runId}/${action}`,{method:'POST',headers:{...header,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()}});
      const v=await r.json();
      if(!r.ok)throw Error(v.error||'That action could not be completed.');
      setStatus(action==='approve'?'Result approved. Thank you.':action==='reject'?'Result marked as not accepted. Your review is recorded.':`Job re-run started${typeof v.creditCost==='number'?` (${v.creditCost} credits)`}:''}.`);
      await load();
    }catch(cause){setStatus(cause instanceof Error?cause.message:'That action could not be completed.');}
    finally{setActionRunId(null)}
  }
  async function enableNotifications(){
    setStatus('');
    try{
      if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))throw Error('Notifications are not supported on this device.');
      const permission=await Notification.requestPermission();
      if(permission!=='granted')throw Error('Notification permission was not granted.');
      const registration=await navigator.serviceWorker.register('/sw-marketing.js');
      const vapid=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if(!vapid)throw Error('Notifications are not configured yet.');
      const existing=await registration.pushManager.getSubscription();
      const key=Uint8Array.from(atob(vapid.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
      const subscription=existing??await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      const r=await fetch('/api/apps/invicta/play/push-subscription',{method:'POST',headers:{...header,'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});
      const v=await r.json();
      if(!r.ok)throw Error(v.error||'Notification registration failed.');
      setStatus('Job notifications are on. We will let you know when a job finishes.');
    }catch(cause){setStatus(cause instanceof Error?cause.message:'Notification registration failed.');}
  }
  async function verifyWorkspace(){
    if(pending||!data?.access)return;
    setPending(true);setStatus('');
    stableRequest.current??=crypto.randomUUID();
    try{
      const r=await fetch('/api/apps/invicta/play',{method:'POST',headers:{...header,'Content-Type':'application/json','Idempotency-Key':stableRequest.current},
        body:JSON.stringify({action:'verify-workspace'})});
      const v=await r.json();
      if(!r.ok||typeof v.runId!=='string'||v.creditCost!==0)throw Error(v.error||'Workspace read-only receipt unverified.');
      stableRequest.current=null;setStatus('Workspace verification recorded. No credits were used.');await load();
    }catch(cause){setStatus(cause instanceof Error?cause.message:'Workspace verification unavailable.')}
    finally{setPending(false)}
  }
  return <main className="mx-auto min-h-dvh max-w-3xl px-4 py-6">
    <header className="mb-4 rounded-xl bg-black p-4 text-white">
      <p className="text-xs font-semibold uppercase tracking-wide">Invicta Android</p>
      <h1 className="text-2xl font-bold">Your workspace</h1><p className="break-all text-sm">{email}</p>
    </header>
    <PlayPrivacyLinks/>
    <nav className="my-4 flex gap-2 border-b" aria-label="Invicta Android sections">
      {(['activity','messages',...(data?.playActionsEnabled?['plans'] as const:[]),'account'] as const).map(t=><button type="button" key={t} onClick={()=>setTab(t)}
        aria-current={tab===t?'page':undefined} className="rounded px-3 py-2 capitalize">{t}</button>)}
    </nav>
    {status&&<p role="status" className="my-2 text-sm">{status}</p>}
    {tab==='activity'&&<section>
      <h2 className="text-xl font-semibold">Existing activity</h2>
      {data?<><p className="mt-2">Existing credit balance: {data.creditBalance??'Unavailable'}</p>
        {!data.access?<p className="rounded border p-3 mt-2">Workspace execution is unavailable for this account. Your privacy and reporting controls remain available.</p>:
          <button type="button" disabled={pending} onClick={()=>void verifyWorkspace()} className="my-3 rounded bg-black px-4 py-2 text-white">
            {pending?'Recording…':'Verify connected workspace (read only, free)'}
          </button>}
        <p className="my-2 text-sm">{data.playActionsEnabled?'Subscriptions in this app are handled by Google Play — see the Plans tab. ':'Purchases are not offered in this Android app. '}Your jobs, messages and results here are your real Invicta workspace.</p>
        {data.playActionsEnabled&&<p className="my-2"><a href="/apps/invicta/studio" className="rounded bg-black px-4 py-2 text-white inline-block">Open the Studio — start or direct a job</a></p>}
        {data.playActionsEnabled&&<button type="button" onClick={()=>void enableNotifications()} className="my-2 rounded border px-4 py-2">Notify me when a job finishes</button>}
        {data.runs.length===0?<p>No Invicta jobs found.</p>:<ul className="space-y-3">
          {data.runs.map(run=><li key={run.id} className="rounded border p-3">
            <p className="font-medium break-words">{run.goal}</p><p className="text-sm">Status: {run.status}</p>
            {run.workspaceCommit&&<p className="break-all text-sm">Verified repository commit: {run.workspaceCommit}</p>}
            {data.playActionsEnabled&&run.status==='completed'&&<>
              {run.review?<p className="text-sm">Your review: {run.review.decision==='approved'?'Approved':'Not accepted'}</p>:null}
              <span className="mt-2 flex gap-2">
                <button type="button" disabled={actionRunId!==null||run.review?.decision==='approved'} onClick={()=>void runAction(run.id,'approve')} className="rounded bg-black px-3 py-2 text-white">Approve result</button>
                <button type="button" disabled={actionRunId!==null||run.review?.decision==='rejected'} onClick={()=>void runAction(run.id,'reject')} className="rounded border px-3 py-2">Not accepted</button>
              </span>
            </>}
            {data.playActionsEnabled&&run.status==='failed'&&<button type="button" disabled={actionRunId!==null} onClick={()=>void runAction(run.id,'rerun')} className="mt-2 rounded bg-black px-3 py-2 text-white">{actionRunId===run.id?'Starting…':'Run it again'}</button>}
            <PlayReportButton targetType="run" targetId={run.id}/>
          </li>)}
        </ul>}
      </>:<p>Loading verified activity…</p>}
    </section>}
    {tab==='messages'&&<section><h2 className="text-xl font-semibold">Existing AI messages</h2>
      {data?.messages.length?<ul className="mt-3 space-y-3">{data.messages.map(message=><li key={message.id} className="rounded border p-3">
        <p className="whitespace-pre-wrap break-words">{message.body}</p><PlayReportButton targetType="message" targetId={message.id}/>
      </li>)}</ul>:<p>No existing AI messages.</p>}
    </section>}
    {tab==='plans'&&data?.playActionsEnabled&&<PlayBillingPanel/>}
    {tab==='account'&&<section><h2 className="text-xl font-semibold">Account and privacy</h2><PlayDeleteAccountForm/></section>}
  </main>
}

