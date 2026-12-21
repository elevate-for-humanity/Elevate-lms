import type { SupabaseClient } from '@supabase/supabase-js';
import { AIAgent } from '../types';
import type { AgentExecutor } from './shared-chat';
import type { MemoryScope } from './shared-memory';
import type { LizzyExecutor } from '../lizzy/engine';
import { commandFromTask } from '../runtime/zora-verification.mjs';

// A worker health check has a service identity, not a learner. Its only deliverable
// is a measured status line. Arbitrary tasks, including tagged writes, do not qualify.
export function isSurfaceCheck(row:Record<string,unknown>) {
  const input=row.tool_input as {proof?:unknown;kind?:unknown}|null;
  const tag=input?.kind==='unified.health' ||
    (typeof input?.proof==='string' && /^engines-release-[a-f0-9]{7,40}$/i.test(input.proof));
  if (!tag || row.tool_name || !row.user_id || row.requested_by!==row.user_id) return false;
  const goal=commandFromTask(row);
  return /^(?:proof \(engines release [a-f0-9]{7,40}\): )?(?:check unified agent health|verify the unified agent surface|write a one-line status confirmation stating that the unified agent surface executed this proof task)\.?$/i.test(goal);
}

export function createSurfaceCheck(db:SupabaseClient, id:string, owner:MemoryScope, token:string, goal:string) {
  const nonce=crypto.randomUUID();
  const stamp=()=>({taskId:id,nonce});
  async function active() {
    const {data,error}=await db.from('ai_tasks')
      .select('id,command,title,description,plan_json,tool_input,tool_name,user_id,requested_by,requires_approval,approval_status,attempts')
      .eq('id',id).eq('agent_type','UNIFIED').eq('status','running')
      .eq('tenant_id',owner.tenantId).eq('user_id',owner.userId).eq('execution_token',token)
      .is('studio_run_id',null).is('studio_run_step_id',null).maybeSingle();
    if(error || !data || !isSurfaceCheck(data) || data.requires_approval ||
       (data.approval_status!=null && data.approval_status!=='not_required') ||
       commandFromTask(data)!==goal) throw new Error('SURFACE_CLAIM_NOT_VERIFIED');
    return data.attempts;
  }
  const repair:AgentExecutor=async ({memory,scope})=>{
    const attempt=await active();
    const probe={...stamp(),attempt};
    await memory.write(scope,'probe:'+id,probe,AIAgent.PARIS);
    return {output:{engine:'paris-queue-inspection',agent:AIAgent.PARIS,...probe}};
  };
  const check:AgentExecutor=async ({memory,scope,prior})=>{
    const found=await memory.read(scope,'probe:'+id);
    const probe=found?.value as ReturnType<typeof stamp> & {attempt:number};
    if(found?.writtenBy!==AIAgent.PARIS || probe?.nonce!==nonce || probe.taskId!==id ||
       (prior.repair as typeof probe)?.nonce!==nonce || probe.attempt!==await active()) throw new Error('SURFACE_PROBE_NOT_VERIFIED');
    const receipt={engine:'ellie-queue-check',agent:AIAgent.ELLIE,...probe,checkedAt:new Date().toISOString()};
    await memory.write(scope,'check:'+id,receipt,AIAgent.ELLIE);
    return {output:receipt};
  };
  async function inspect() {
    const attempt=await active();
    const {data,error}=await db.from('agent_memory').select('written_by,value')
      .eq('tenant_id',owner.tenantId).eq('user_id',owner.userId).eq('memory_key','check:'+id).maybeSingle();
    if(error || data?.written_by!==AIAgent.ELLIE || data.value?.nonce!==nonce ||
       data.value.taskId!==id || data.value.attempt!==attempt || !data.value.checkedAt) throw new Error('SURFACE_CHECK_MISSING');
    return `Unified agent task ${id} executed on attempt ${attempt}. Queue ownership and shared memory confirmed at ${data.value.checkedAt}.`;
  }
  const produce:LizzyExecutor=async (command,context)=>{
    if(command!==goal || context.actorId!==owner.userId || context.tenantId!==owner.tenantId)
      throw new Error('SURFACE_SCOPE_MISMATCH');
    const line=await inspect();
    return {ok:true,executed:true,status:'completed',tool:'unified.health',message:line,payload:line};
  };
  async function verify(output:unknown) {
    if(typeof output!=='string' || output!==await inspect()) throw new Error('SURFACE_OUTPUT_NOT_VERIFIED');
  }
  return {repair,check,produce,verify};
}
