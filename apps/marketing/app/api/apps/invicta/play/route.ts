import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import { NextRequest,NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import { getInvictaCreditBalance } from '@/lib/invicta/credits';
import { getInvictaSessionLimit } from '@/lib/invicta/sessions';
import { playActionsEnabled } from '@/lib/invicta/play-distribution';
import { PLAY_REVIEW_EVENT, latestPlayReview } from '@/lib/invicta/play-review';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { sendEmail } from '@/lib/email/service';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { siteUrls } from '@/lib/utils/site-urls';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
async function verified(){
  const supabase=await createClient();
  const session=await getVerifiedUser(supabase);
  if(session.status==='verification_unavailable')return {error:json({error:'Sign-in verification is temporarily unavailable.'},503)};
  if(!session.user)return{error:json({error:'Sign in first.'},401)};
  return{user:session.user,db:await requireAdminClient() as SupabaseClient<any>};
}
export async function GET(){
  const result=await verified();
  if(result.error)return result.error;
  const {db,user}=result;
  const [access,credits,runs,messages]=await Promise.all([
    getInvictaAccess(user.id,db).catch(()=>null),getInvictaCreditBalance(db,user.id).catch(()=>null),
    db.from('studio_runs').select('id,goal,status,created_at,completed_at,result').eq('user_id',user.id).or(INVICTA_CUSTOMER_RUN_FILTER).order('created_at',{ascending:false}).limit(50),
    db.from('invicta_chat_messages').select('id,role,body,created_at').eq('user_id',user.id).eq('role','studio').order('created_at',{ascending:false}).limit(40),
  ]);
  if(runs.error||messages.error)return json({error:'Your Invicta activity could not be verified.'},503);
  const runIds=(runs.data??[]).map(r=>r.id);
  const evidence=runIds.length?await db.from('studio_run_events').select('run_id').in('run_id',runIds).eq('event_type','invicta.job.submitted'):{data:[],error:null};
  if(evidence.error)return json({error:'Your Invicta activity could not be verified.'},503);
  const owned=new Set((evidence.data??[]).map(e=>e.run_id));
  // Post-approval action state (prepared Dec 27, 2026): the customer's
  // latest review per run, read from the append-only review events. The
  // flag itself is reported so the Play UI only renders action controls
  // when INVICTA_PLAY_ACTIONS is on; while it is off the UI is unchanged.
  const reviews=runIds.length?await db.from('studio_run_events').select('run_id,payload,created_at').in('run_id',runIds).eq('event_type',PLAY_REVIEW_EVENT).order('created_at',{ascending:false}):{data:[],error:null};
  if(reviews.error)return json({error:'Your Invicta activity could not be verified.'},503);
  const reviewByRun=new Map<string,ReturnType<typeof latestPlayReview>>();
  for(const row of reviews.data??[]){
    if(reviewByRun.has(row.run_id))continue;
    const review=latestPlayReview([row]);
    if(review)reviewByRun.set(row.run_id,review);
  }
  return json({access:access?.allowed===true,creditBalance:credits,playActionsEnabled:playActionsEnabled(),
    runs:(runs.data??[]).filter(r=>owned.has(r.id)).map(r=>{
      const proof=r.result as {source?:string;commit?:string}|null;
      return {id:r.id,goal:r.goal,status:r.status,createdAt:r.created_at,completedAt:r.completed_at,review:reviewByRun.get(r.id)??null,
        workspaceCommit:proof?.source==='customer_provider_readback'&&/^[a-f0-9]{40}$/.test(proof.commit??'')?proof.commit:null};
    }),messages:messages.data??[]});
}
export async function POST(request:NextRequest){
  const origin=request.headers.get('origin');
  if(!origin||(origin!==new URL(siteUrls.site).origin&&origin!==request.nextUrl.origin))return json({error:'Request origin could not be verified.'},403);
  const limit=await applyRateLimit(request,'strict');if(limit)return limit;
  const result=await verified();if(result.error)return result.error;
  const {user,db}=result;
  const body=await request.json().catch(()=>null);
  if(body?.action==='verify-workspace'){
    // Fixed zero-cost RPC, never the general job API or paid candidate. An
    // unavailable migration/receipt cannot trigger a legacy paid fallback.
    const requestId=request.headers.get('Idempotency-Key');
    if(!requestId||!id.test(requestId))return json({error:'A stable verification request ID is required.'},400);
    let capacity:number|null;
    try{
      const access=await getInvictaAccess(user.id,db);
      if(!access.allowed)return json({error:'Workspace verification is unavailable for this account.'},403);
      capacity=await getInvictaSessionLimit(db,access);
    }catch{return json({error:'Verification admission is temporarily unavailable.'},503)}
    const {data,error}=await db.rpc('admit_invicta_workspace_inspection_v1' as never,{p_user_id:user.id,p_request_id:requestId,p_limit:capacity} as never);
    const receipt=data as {status?:string;run_id?:string;scope?:{user_id?:string}}|null;
    if(error||!receipt)return json({error:'Workspace verification receipt is unavailable. Retry the same request. No credits were charged.'},503);
    if(receipt.status==='capacity')return json({error:'Your current session limit is reached.'},429);
    if(receipt.status==='workspace_not_ready')return json({error:'That check needs your workspace: connect your GitHub and Supabase accounts — an optional plug-in under Connectors — and I will run it right away.'},409);
    if(receipt.status!=='accepted'||receipt.scope?.user_id!==user.id||typeof receipt.run_id!=='string')
      return json({error:'Workspace verification receipt could not be verified.'},503);
    return json({ok:true,runId:receipt.run_id,creditCost:0},201);
  }
  const deletion=body?.action==='delete-account';
  if(!deletion&&body?.action!=='report-ai')return json({error:'This Android app does not accept purchases or paid coding jobs.'},403);
  if(deletion&&(body.confirm!=='DELETE MY ACCOUNT'||!user.email))return json({error:'Confirm that you are requesting account and associated data deletion.'},400);
  const reason=typeof body?.reason==='string'?body.reason:null;
  const targetType=typeof body?.targetType==='string'?body.targetType:null;
  const targetId=typeof body?.targetId==='string'?body.targetId:null;
  if(!deletion&&(!targetId||!id.test(targetId)||!['run','message'].includes(targetType??'')||
    !['unsafe_content','harassment','privacy','misleading','other'].includes(reason??'')))return json({error:'Choose a valid owned AI output and report reason.'},400);
  const detail=typeof body?.detail==='string'?body.detail.trim():'';
  if(detail.length>500)return json({error:'Keep optional notes under 500 characters.'},400);
  const {data,error}=await db.rpc('submit_invicta_play_request_v1' as never,{p_user_id:user.id,p_email:deletion?user.email:null,
    p_kind:deletion?'delete_account':'report_ai',p_target_type:deletion?null:targetType,p_target_id:deletion?null:targetId,
    p_reason:deletion?null:reason,p_detail:deletion?'':detail} as never);
  const receipt=data as {status?:string;ticket_id?:string;deletion_request_id?:string|null;created?:boolean}|null;
  if(error||!receipt)return json({error:'The request could not be recorded. Please try again.'},503);
  if(receipt.status==='not_found')return json({error:'That reported item was not found in your Invicta account.'},404);
  if(receipt.status!=='recorded'||!receipt.ticket_id||!id.test(receipt.ticket_id))return json({error:'The request receipt could not be verified.'},503);
  // Staff notification is supplementary; no customer source or email goes
  // in this notification. The existing support queue is the durable receipt.
  if(receipt.created){
    try {await sendEmail({to:PLATFORM_DEFAULTS.supportEmail,subject:deletion?'Invicta privacy request':'Invicta AI safety report',
      text:'A verified Invicta user submitted a new support ticket. Review authorized ticket '+receipt.ticket_id+'.',
      html:'<p>A verified Invicta user submitted a support ticket. Review authorized ticket '+receipt.ticket_id+'.</p>',singleAttempt:true});}
    catch{/* ticket already exists */}
  }
  return json({ok:true,ticketId:receipt.ticket_id,deletionRequestId:receipt.deletion_request_id??null},201);
}
