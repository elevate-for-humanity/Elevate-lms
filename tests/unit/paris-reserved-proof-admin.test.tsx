import React from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {NextRequest} from 'next/server';
import ParisSupervisionPanel from '@/components/admin/ParisSupervisionPanel';
import {GET, POST} from '@/apps/admin/app/api/paris/supervision/route';
import {RESERVED_PROOF_ID, consumeOwnerProofGrant} from '@/lib/ai/runtime/reserved-proof.mjs';

const mocked=vi.hoisted(()=>({auth:vi.fn(),db:vi.fn()}));
vi.mock('@/lib/admin/guards',()=>({apiRequireAdmin:mocked.auth}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocked.db}));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:async()=>null}));
vi.mock('@/lib/version/getAppVersion',()=>({getAppVersion:()=>'b'.repeat(40)}));

const origin='https://admin.example.test';
const route=origin+'/api/paris/supervision';
const branch='studio/a7e8d23d-proof';
const sha='a'.repeat(40);
const intent={action:'authorize-final-proof',repairId:RESERVED_PROOF_ID,attempt:3,revision:7};
const now=()=>new Date().toISOString();

function model(){
  const row={id:RESERVED_PROOF_ID,actor_id:'owner',status:'blocked',source_job_id:null,release_sha:null,
    attempt_count:2,ledger_revision:7,updated_at:now(),fingerprint:'proof:business-admin-video-queue-claim-20261203',
    error_code:'PARIS_PATCH_FAILED: PARIS_PLANNER_STRATEGY_EXHAUSTED',
    candidate:{kind:'planner-checkpoint',checkpoint:{branch,baseSha:sha,headSha:sha,complete:false,writes:0,commits:[],
      changedFiles:[],strategyStop:{stops:3}}},attempt_history:[{retryReason:'zero-write-planner-v2'}],
    verification:{} as Record<string,unknown>};
  const state={row,proofReadFails:false};
  const fake={from(table:string){
    const filters=new Map<string,unknown>();let patch:Record<string,unknown>|null=null;let head=false;
    const matches=()=>[...filters].every(([k,v])=>Reflect.get(row,k)===v);
    const query={
      update(value:Record<string,unknown>){patch=value;return query;},
      select(_?:string,options?:{head?:boolean}){head=options?.head===true;return query;},
      eq(key:string,v:unknown){filters.set(key,v);return query;},gte(){return query;},
      order(){return query;},limit(){return query;},
      async maybeSingle(){
        if(table==='paris_autopilot_policy')return {data:{id:true,enabled:true,actor_id:'owner',last_tick_at:now()}};
        if(state.proofReadFails&&!patch)return {error:new Error('proof read failed')};
        if(!matches())return {data:null};
        if(patch){Object.assign(row,patch);row.ledger_revision++;}
        return {data:structuredClone(row)};
      },
      then(resolve:(result:unknown)=>unknown){
        if(head)return resolve({count:table==='paris_code_repairs'&&matches()?1:0});
        return resolve({data:[]});
      },
    };
    return query;
  }};
  mocked.db.mockResolvedValue(fake);return {state,fake};
}

function request(body:unknown,from=origin){
  return new NextRequest(route,{method:'POST',headers:{origin:from,'content-type':'application/json'},
    body:JSON.stringify(body)});
}
function connectUI(){
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>init?.method==='POST'
    ? POST(request(JSON.parse(String(init.body)))) : GET(new NextRequest(route))));
}

beforeEach(()=>mocked.auth.mockResolvedValue({id:'owner',role:'admin'}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks();});

it('posts from the owner panel, retains a single grant and consumes it through the signed-worker transition',async()=>{
  const {state,fake}=model();connectUI();render(<ParisSupervisionPanel/>);
  fireEvent.click(await screen.findByRole('button',{name:'Authorize final repair attempt'}));
  expect(await screen.findByText("Awaiting the signed worker's readiness checks.")).toBeInTheDocument();
  expect((await POST(request(intent))).status).toBe(409);
  expect(state.row.status).toBe('blocked');
  const observed=structuredClone(state.row);
  const consume=()=>consumeOwnerProofGrant(fake,observed,'owner',{sha:'b'.repeat(40),comparisonStatus:'ahead'},
    {ref:'refs/heads/'+branch,object:{type:'commit',sha}},true);
  expect(await consume()).toBe(true);expect(await consume()).toBe(false);
  expect(state.row).toMatchObject({status:'queued',attempt_count:2,ledger_revision:9,
    verification:{ownerProofGrant:{actorId:'owner',attempt:3,consumedAt:expect.any(String)}}});
});

it('rejects wrong-origin, non-owner, and stale actions and shows the stale result in the panel',async()=>{
  const {state}=model();
  expect((await POST(request(intent,'https://other.example.test'))).status).toBe(403);
  mocked.auth.mockResolvedValue({id:'another-admin',role:'admin'});
  expect((await POST(request(intent))).status).toBe(403);
  mocked.auth.mockResolvedValue({id:'owner',role:'admin'});connectUI();
  render(<ParisSupervisionPanel/>);
  const authorize=await screen.findByRole('button',{name:'Authorize final repair attempt'});
  state.row.ledger_revision++;
  fireEvent.click(authorize);
  expect(await screen.findByText('The proof changed. Refresh before trying again.')).toBeInTheDocument();
  expect(state.row.verification).toEqual({});
});

it('preserves the supervision panel if only the optional owner proof is unavailable',async()=>{
  const {state}=model();state.proofReadFails=true;connectUI();render(<ParisSupervisionPanel/>);
  expect(await screen.findByText('Reserved proof status is unavailable. Refresh supervision to check again.')).toBeInTheDocument();
  expect(screen.getByText('Enabled · One repair at a time.')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Authorize final repair attempt'})).not.toBeInTheDocument();
});
