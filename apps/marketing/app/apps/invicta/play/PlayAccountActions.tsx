'use client';
import {useState} from 'react';
import Link from 'next/link';
import {INVICTA_PLAY_DELETE_PATH,INVICTA_PLAY_PRIVACY_PATH,INVICTA_PLAY_HEADER,INVICTA_PLAY_HEADER_VALUE} from '@/lib/invicta/play-distribution';

const headers={'Content-Type':'application/json',[INVICTA_PLAY_HEADER]:INVICTA_PLAY_HEADER_VALUE};

export function PlayReportButton({targetType,targetId}:{targetType:'run'|'message';targetId:string}) {
  const [open,setOpen]=useState(false),[reason,setReason]=useState('unsafe_content'),[detail,setDetail]=useState('');
  const [pending,setPending]=useState(false),[notice,setNotice]=useState('');
  async function report(){
    if(pending)return;
    setPending(true);setNotice('');
    try{
      const res=await fetch('/api/apps/invicta/play',{method:'POST',headers,body:JSON.stringify({action:'report-ai',targetType,targetId,reason,detail})});
      const body=await res.json();
      if(!res.ok||!body.ticketId)throw Error(body.error||'Report could not be recorded.');
      setNotice('Report recorded. Support reference: '+body.ticketId);setDetail('');setOpen(false);
    }catch(cause){setNotice(cause instanceof Error?cause.message:'Report could not be recorded.');}
    finally{setPending(false)}
  }
  return <div className="mt-2">
    <button type="button" className="underline text-sm" onClick={()=>setOpen(!open)}>Report AI content</button>
    {open&&<div className="mt-2 rounded border p-3">
      <label className="block text-sm">Reason<select value={reason} onChange={event=>setReason(event.target.value)} className="block w-full rounded border p-2">
        <option value="unsafe_content">Unsafe or inappropriate content</option><option value="harassment">Hate or harassment</option><option value="privacy">Privacy concern</option><option value="misleading">Misleading content</option><option value="other">Other</option>
      </select></label>
      <label className="mt-2 block text-sm">Optional detail (do not include passwords or source code)
        <textarea value={detail} onChange={event=>setDetail(event.target.value)} maxLength={500} rows={2} className="block w-full rounded border p-2"/>
      </label>
      <button type="button" disabled={pending} onClick={()=>void report()} className="mt-2 rounded bg-black px-4 py-2 text-white">{pending?'Recording…':'Submit report'}</button>
    </div>}
    {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
  </div>
}

export function PlayDeleteAccountForm(){
  const [confirm,setConfirm]=useState(''),[pending,setPending]=useState(false),[notice,setNotice]=useState('');
  async function submit(event:React.FormEvent){
    event.preventDefault();if(confirm!=='DELETE MY ACCOUNT'||pending)return;
    setPending(true);setNotice('');
    try{
      const res=await fetch('/api/apps/invicta/play',{method:'POST',headers,body:JSON.stringify({action:'delete-account',confirm})});
      const body=await res.json();
      if(!res.ok||!body.deletionRequestId)throw Error(body.error||'Account deletion request could not be recorded.');
      setNotice('Your account and associated data deletion request is recorded, not completed. Privacy reference: '+body.deletionRequestId);setConfirm('');
    }catch(cause){setNotice(cause instanceof Error?cause.message:'Request could not be recorded.');}
    finally{setPending(false)}
  }
  return <form onSubmit={submit} className="mt-4 rounded border p-4">
    <h2 className="font-semibold">Request account and associated data deletion</h2>
    <p className="mt-2 text-sm">This requests deletion of your shared Invicta/Elevate account, not just removal of the Android app. Our privacy team reviews the request, verifies your identity and applicable retention obligations, and handles follow-through. No account or customer-owned repository is automatically deleted by this form.</p>
    <label className="mt-3 block text-sm">Type DELETE MY ACCOUNT to confirm
      <input value={confirm} onChange={event=>setConfirm(event.target.value)} className="block w-full rounded border p-2" autoComplete="off"/>
    </label>
    <button type="submit" disabled={pending||confirm!=='DELETE MY ACCOUNT'} className="mt-3 rounded bg-black px-4 py-2 text-white disabled:opacity-50">{pending?'Recording…':'Request deletion'}</button>
    {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
    <p className="mt-2 text-sm">See <Link className="underline" href={INVICTA_PLAY_PRIVACY_PATH}>privacy and retention details</Link>.</p>
  </form>
}
export function PlayPrivacyLinks(){return <nav className="flex flex-wrap gap-4 text-sm" aria-label="Privacy and support">
  <Link className="underline" href={INVICTA_PLAY_PRIVACY_PATH}>Privacy</Link>
  <Link className="underline" href={INVICTA_PLAY_DELETE_PATH}>Delete account</Link>
</nav>}
