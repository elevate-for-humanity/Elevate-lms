import {NextRequest,NextResponse} from 'next/server';
import {apiRequireDevStudio} from '@/lib/devstudio/api-auth';
import {applyRateLimit} from '@/lib/api/withRateLimit';
import {hasPermission,normalizeRoles} from '@/lib/rbac/role-matrix';
import {requireAdminClient} from '@/lib/supabase/admin';
import {authorizeParisSingleRepair,readParisSingleRepairReview} from '@/lib/ai/runtime/code-repair';
import {revokeSingleRepair} from '@/lib/ai/runtime/single-repair-admission.mjs';
import {describeParisPhaseFailure} from '@/lib/devstudio/paris-phase-error.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Context={params:Promise<{id:string}>};

async function owner(request:NextRequest){
 const auth=await apiRequireDevStudio(request);
 if(auth.error)return {error:auth.error};
 if(!normalizeRoles([...auth.effectiveRoles]).some(role=>hasPermission(role,'access_dev_tools')))
  return {error:NextResponse.json({error:'Dev Studio authority required'},{status:403})};
 return {id:auth.id};
}
function failure(error:unknown){
 const result=describeParisPhaseFailure(error);
 console.error('[PARIS] admission request failed',result.errorCode,result.diagnostic);
 return NextResponse.json({error:'Repair admission was not changed.',errorCode:result.errorCode},{status:result.status});
}

export async function GET(request:NextRequest,context:Context){
 const auth=await owner(request);if(auth.error)return auth.error;
 const {id}=await context.params;
 if(!uuid.test(id))return NextResponse.json({error:'Repair ID required'},{status:400});
 try{return NextResponse.json(await readParisSingleRepairReview(id,auth.id!),{headers:{'Cache-Control':'no-store'}});}
 catch(error){return failure(error);}
}

export async function POST(request:NextRequest,context:Context){
 const limited=await applyRateLimit(request,'strict');if(limited)return limited;
 const auth=await owner(request);if(auth.error)return auth.error;
 const {id}=await context.params;
 const body=await request.json().catch(()=>null);
 if(!uuid.test(id)||!body||typeof body!=='object'||Array.isArray(body))
  return NextResponse.json({error:'A repair ID and JSON object are required'},{status:400});
 try{
  if(body.action==='authorize'){
   if(!uuid.test(body.requestId??'')||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||
     !Number.isSafeInteger(body.expectedAttempt)||body.expectedAttempt<0||
     typeof body.expiresAt!=='string'||!Number.isFinite(Date.parse(body.expiresAt))||
     !/^[a-f0-9]{40}$/.test(body.expectedMainSha??''))
    return NextResponse.json({error:'Exact reviewed repair revision, attempt, main SHA, request ID and expiry are required'},{status:400});
   // The authenticated account is the issuer; no request field can choose an
   // actor, enable the queue, create a repair, or dispatch a worker.
   const receipt=await authorizeParisSingleRepair({requestId:body.requestId,repairId:id,reviewerId:auth.id!,
    expectedRevision:body.expectedRevision,expectedAttempt:body.expectedAttempt,
    expiresAt:body.expiresAt,expectedMainSha:body.expectedMainSha});
   return NextResponse.json({id:receipt.id,repairId:receipt.repair_id,state:receipt.state,
    expectedMainSha:receipt.expected_main_sha,expiresAt:receipt.expires_at,globalAdmissionsEnabled:false},
    {headers:{'Cache-Control':'no-store'}});
  }
  if(body.action==='revoke'&&uuid.test(body.admissionId??'')){
   const db=await requireAdminClient();
   const existing=await db.from('paris_repair_admissions').select('repair_id').eq('id',body.admissionId).maybeSingle();
   if(existing.error)throw existing.error;
   if(existing.data?.repair_id!==id)throw Error('PARIS_ADMISSION_OWNER_REQUIRED');
   const receipt=await revokeSingleRepair(db,{admissionId:body.admissionId,reviewerId:auth.id!});
   return NextResponse.json({id:receipt.id,repairId:receipt.repair_id,state:receipt.state,
    revokedAt:receipt.revoked_at,reservationHeld:receipt.closed_at==null},{headers:{'Cache-Control':'no-store'}});
  }
  return NextResponse.json({error:'An authorize or revoke action is required'},{status:400});
 }catch(error){return failure(error);}
}
