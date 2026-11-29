import test from 'node:test';
import assert from 'node:assert/strict';
import { assertQaApprenticeshipEnrollment, scopeQaHolderAssignmentAlert } from './qa-host-shop-alert-cleanup.mjs';

const enrollmentId = '00000000-0000-4000-8000-000000000001';
const apprenticeId = '00000000-0000-4000-8000-000000000002';
const otherId = '00000000-0000-4000-8000-000000000003';
const state = { enrollmentId, runId: '123-shop-0', marker: 'qa-e2e-123-shop-0', apprentice: { id: apprenticeId, email: 'qa-e2e-123-shop-0-apprentice@qa.invalid' } };
const row = { id: enrollmentId, user_id: apprenticeId, student_id: apprenticeId, email: state.apprentice.email, source: 'qa_e2e', draft_data: { qa_e2e: true, qa_run_id: state.runId, disposable: true } };

test('only exact run-owned disposable enrollment is eligible for cleanup', () => {
  assert.doesNotThrow(() => assertQaApprenticeshipEnrollment(state, row));
  for (const mismatch of [{id: otherId}, {student_id: otherId}, {user_id: otherId}, {email: 'actual@example.com'}, {source: 'application'}, {draft_data: {...row.draft_data, qa_run_id: 'other'}}, {draft_data: {...row.draft_data, disposable: false}}]) {
    assert.throws(() => assertQaApprenticeshipEnrollment(state, {...row, ...mismatch}), /non-fixture enrollment/);
  }
});

test('idempotent cleanup accepts an absent row but never an invalid checkpoint', () => {
  assert.doesNotThrow(() => assertQaApprenticeshipEnrollment(state, null));
  assert.throws(() => assertQaApprenticeshipEnrollment({...state, marker: 'other'}, null), /incomplete enrollment identity/);
  assert.throws(() => assertQaApprenticeshipEnrollment({...state, apprentice: null}, null), /incomplete enrollment identity/);
});

test('delete and verification can share an exact alert scope without touching other notifications', () => {
  const filters = [];
  const query = { eq(k,v) {filters.push(['eq',k,v]); return this;}, like(k,v) {filters.push(['like',k,v]); return this;} };
  assert.equal(scopeQaHolderAssignmentAlert(query, enrollmentId, apprenticeId), query);
  assert.deepEqual(filters, [
    ['eq','type','system'], ['eq','title','New Student Assigned'],
    ['eq','metadata->>enrollment_id',enrollmentId], ['eq','metadata->>student_id',apprenticeId],
    ['like','idempotency_key',`program-holder-enrollment:${enrollmentId}:%`],
  ]);
  assert.throws(() => scopeQaHolderAssignmentAlert(query, '%', apprenticeId), /exact enrollment and apprentice IDs/);
  assert.throws(() => scopeQaHolderAssignmentAlert(query, enrollmentId, undefined), /exact enrollment and apprentice IDs/);
});

import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeCrossShopJournal, markCrossShopStarted, readCrossShopCleanupOrder, crossShopCleanupOrder } from './qa-cross-shop-provision-journal.mjs';

test('cross-shop teardown targets only attempted children, in reverse order', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cross-shop-journal-'));
  try {
    const path = join(dir, 'journal.json');
    let journal = await initializeCrossShopJournal(path, 'run-1');
    assert.deepEqual(await readCrossShopCleanupOrder(path, 'run-1'), []);
    journal = await markCrossShopStarted(path, journal, 'run-1', 0);
    // First child can fail before second is even started.
    assert.deepEqual(await readCrossShopCleanupOrder(path, 'run-1'), [0]);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).started, [0]);
    await assert.rejects(initializeCrossShopJournal(path, 'run-1'), /requires reconciliation/);
    journal = await markCrossShopStarted(path, journal, 'run-1', 1);
    assert.deepEqual(await readCrossShopCleanupOrder(path, 'run-1'), [1, 0]);
    await assert.rejects(readCrossShopCleanupOrder(path, 'another-run'), /Invalid exact-run/);
    await assert.rejects(readCrossShopCleanupOrder(join(dir, 'missing.json'), 'run-1'), /ENOENT/);
    for (const started of [[1], [0, 0], [0, 1, 2], ['0']]) {
      assert.throws(() => crossShopCleanupOrder({runId:'run-1', started}, 'run-1'), /Invalid exact-run/);
    }
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
});

import { assertCrossShopTarget, assertCrossShopChildState, cleanupCrossShopMatches } from './qa-cross-shop-match-cleanup.mjs';

function mockCrossShop({mode='ok', mismatch={}, shopMismatch={}, rowsOverride}={}) {
  const state={runId:'123-shop-0',marker:'qa-e2e-123-shop-0',shopId:'shop-id',host:{id:'host-id',email:'qa-e2e-123-shop-0-host@qa.invalid'},apprentice:{id:'apprentice-id',email:'qa-e2e-123-shop-0-apprentice@qa.invalid'}};
  const row={id:'match-id',apprentice_id:state.apprentice.id,apprentice_email:state.apprentice.email,apprentice_name:'[QA E2E] Barber Apprentice',host_shop_id:state.shopId,program_slug:'barber-apprenticeship',...mismatch};
  let rows=rowsOverride??[row]; const deletes=[];
  const db={from(table){let operation='select', filters={};
    const q={select(){return q},delete(){operation='delete';return q},eq(k,v){filters[k]=v;return q},limit(){return q},maybeSingle(){return q},
      then(resolve){let result;
        if(operation==='delete'){
          deletes.push({...filters});
          if(mode==='deleteError')result={error:{message:'delete failed'}};
          else {if(mode!=='residual') rows=rows.filter(r=>!Object.entries(filters).every(([k,v])=>r[k]===v));result={data:null,error:null};}
        }else if(table==='profiles')result={data:{id:state.apprentice.id,email:state.apprentice.email},error:null};
        else if(table==='host_shops')result={data:{id:state.shopId,name:`[QA E2E] Host Shop ${state.runId}`,owner_id:state.host.id,...shopMismatch},error:null};
        else if(mode==='readError')result={error:{message:'read failed'}};
        else result={data:rows.filter(r=>r.apprentice_email===filters.apprentice_email),error:null};
        resolve(result);
      }};return q}};
  return {state,db,deletes,row};
}

async function crossShopScenarios() {
  const results=[];
  const check=(condition,label)=>{if(!condition)throw new Error(label)};
  const reject=async(fn,pattern)=>{let caught;try{await fn()}catch(e){caught=e}check(caught&&pattern.test(caught.message),'expected '+pattern+', received '+caught?.message)};
  const scenario=async(name,fn)=>{await fn();results.push(name)};
  await scenario('target guard rejects unapproved production and unrelated hosts',async()=>{
    assertCrossShopTarget('https://isdgjcdabhxxozarmxta.supabase.co','');
    assertCrossShopTarget('https://cuxzzpsyufcewtmicszk.supabase.co','1');
    for(const [url,flag] of [['https://cuxzzpsyufcewtmicszk.supabase.co',''],['https://other.supabase.co','1'],['https://cuxzzpsyufcewtmicszk.supabase.co.evil.example','1']])await reject(()=>assertCrossShopTarget(url,flag),/explicit production opt-in/);
  });
  await scenario('recover match despite missing receipt and verify replay',async()=>{
    const f=mockCrossShop();await cleanupCrossShopMatches(f.db,f.state,'123',0);
    check(f.deletes.length===1&&Object.keys(f.deletes[0]).length===6,'delete exact scope');
    await cleanupCrossShopMatches(f.db,f.state,'123',0);check(f.deletes.length===1,'idempotent');
  });
  await scenario('reject stale child checkpoint before delete',async()=>{
    const f=mockCrossShop();await reject(()=>cleanupCrossShopMatches(f.db,f.state,'999',0),/does not belong/);check(!f.deletes.length,'no delete');
  });
  await scenario('reject unrelated student or shop or marker before delete',async()=>{
    for(const mismatch of [{apprentice_id:'other'},{host_shop_id:'other'},{apprentice_name:'Real name'},{program_slug:'other'}]){
      const f=mockCrossShop({mismatch});await reject(()=>cleanupCrossShopMatches(f.db,f.state,'123',0),/ownership mismatch/);check(!f.deletes.length,'no delete');
    }
  });
  await scenario('reject shop owner mismatch before delete',async()=>{
    const f=mockCrossShop({shopMismatch:{owner_id:'other'}});await reject(()=>cleanupCrossShopMatches(f.db,f.state,'123',0),/not an attested/);check(!f.deletes.length,'no delete');
  });
  await scenario('reject ambiguous matches before delete',async()=>{
    const original=mockCrossShop();const f=mockCrossShop({rowsOverride:[original.row,{...original.row,id:'second'}]});await reject(()=>cleanupCrossShopMatches(f.db,f.state,'123',0),/ambiguous/);check(!f.deletes.length,'no delete');
  });
  await scenario('report query, deletion and residual verification failures',async()=>{
    for(const [mode,pattern] of [['readError',/load run-owned/],['deleteError',/delete exact/],['residual',/cleanup incomplete/]]){
      const f=mockCrossShop({mode});await reject(()=>cleanupCrossShopMatches(f.db,f.state,'123',0),pattern);
      check(f.deletes.length===(mode==='readError'?0:1),'correct deletion count');
    }
  });
  return results;
}

test('cross-shop match cleanup recovers exact fixtures without trusting a local match receipt', async () => {
  assert.equal((await crossShopScenarios()).length, 7);
});
