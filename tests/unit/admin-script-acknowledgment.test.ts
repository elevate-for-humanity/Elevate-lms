import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const state=vi.hoisted(()=>({error:false,missing:false,existing:null as null|{id:string},write:null as Record<string,unknown>|null,roles:['admin'],authError:null as NextResponse|null,privileged:0,scoped:0}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:vi.fn(async()=>null)}));
vi.mock('@/lib/audit/withApiAudit',()=>({withApiAudit:(_:unknown,handler:unknown)=>handler}));
vi.mock('@/lib/admin/guards',()=>({apiRequireRoles:vi.fn(async()=>({user:{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},effectiveRoles:state.roles,error:state.authError}))}));
const db=()=>({from(){let write=false;const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:state.existing,error:state.error?{}:null}),upsert:(x:Record<string,unknown>)=>{write=true;state.write=x;return q;},single:async()=>({data:state.missing?null:write?state.write:null,error:state.error?{}:null})};return q;}});
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:vi.fn(async()=>{state.privileged++;return db();})}));
vi.mock('@/lib/supabase/server',()=>({createClient:vi.fn(async()=>{state.scoped++;return db();})}));
import { POST } from '@/apps/admin/app/api/admin/script-acknowledgment/route';
const payload={intakeId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',scriptId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',acknowledged:true};
const request=(body:unknown=payload)=>new NextRequest('https://admin.elevateforhumanity.org/api/admin/script-acknowledgment',{method:'POST',body:JSON.stringify(body)});
beforeEach(()=>{state.error=false;state.missing=false;state.existing=null;state.write=null;state.roles=['admin'];state.authError=null;state.privileged=0;state.scoped=0;});
it('returns success only after persisted state readback with a repeatable identity',async()=>{
 const first=await POST(request());expect(first.status).toBe(200);const body=await first.json();expect(body.success).toBe(true);const id=body.id;
 const second=await POST(request());expect((await second.json()).id).toBe(id);expect(state.write).not.toHaveProperty('acknowledged');expect(state.write?.status).toBe('acknowledged');
});
it('reuses existing durable identity and records withdrawal explicitly',async()=>{
 state.existing={id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd'};const response=await POST(request({...payload,acknowledged:false}));expect(response.status).toBe(200);expect(state.write?.id).toBe(state.existing.id);expect(state.write?.status).toBe('withdrawn');expect(state.write?.acknowledged_at).toBeNull();
});
it.each([{intakeId:'1',scriptId:'2',acknowledged:true},{...payload,acknowledged:'true'},{...payload,scriptId:null}])('rejects invalid mutation contracts before writing',async input=>{
 const response=await POST(request(input));expect(response.status).toBe(400);expect(state.write).toBeNull();
});
it('preserves staff session boundaries instead of escalating staff to service role',async()=>{
 state.roles=['staff'];const response=await POST(request());expect(response.status).toBe(200);expect(state.privileged).toBe(0);expect(state.scoped).toBe(1);
});
it('returns authentication failures without reading records',async()=>{state.authError=NextResponse.json({error:'Forbidden'},{status:403});expect((await POST(request())).status).toBe(403);expect(state.write).toBeNull();});
it.each(['error','missing'] as const)('never reports saved for database %s',async key=>{state[key]=true;const response=await POST(request());expect(response.status).toBe(503);expect((await response.json()).success).toBe(false);});
