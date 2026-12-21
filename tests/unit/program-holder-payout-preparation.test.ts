import { describe, expect, it } from 'vitest';
import { preparePayoutSchedule } from '@/lib/program-holder/prepare-payout-schedule';
import { paymentAddendum } from '@/lib/program-holder/payment-addendum';

const enrollment = '11111111-1111-4111-8111-111111111111';
const holder = '22222222-2222-4222-8222-222222222222';
const request = { enrollment_id: enrollment, program_holder_id: holder };
function fixture() {
  const features: any = {
    payment_addendum: {
      title: 'Training agreement', paragraphs: ['Individual terms'], checklist: ['Read'],
      total_cents: 159725, start_cents: 61750, completion_cents: 97975,
    },
  };
  const rows: Record<string, any[]> = {
    profiles: [{id:'actor',role:'admin'}, {id:'learner',role:'student'}],
    program_enrollments: [{id:enrollment, program_id:'trade',program_holder_id:holder,
      user_id:'learner', status:'active', payout_status:'not_triggered'}],
    program_holders: [{id: holder, user_id:'owner',mou_signed:true,mou_status:'signed',features}],
    program_holder_programs: [{program_holder_id:holder,program_id:'trade',status:'active',role_in_program:'training_provider'}],
    payout_schedules: [],
    program_holder_payout_transactions: [],
    license_agreement_acceptances: [{user_id:'owner',agreement_type:'program_holder_mou',
      document_version: paymentAddendum(features,holder)!.version}],
  };
  const state = { error: '', conflict: '' };
  const db = { from(table: string) {
    const filters: [string, unknown][] = [];
    let write: any, single = false;
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push([key,value]); return q; },
      limit: () => q,
      single: () => {single = true; return q;},
      maybeSingle: () => {single = true; return q;},
      insert: (value: any) => { expect(table).toBe('payout_schedules'); write = value; return q; },
      then: (resolve: any) => {
        if(state.error===table) return resolve({error:{code:'unavailable'}});
        if(write) {
          if(state.conflict) {
            rows[table]!.push({...write,id:'raced',user_id:state.conflict});
            return resolve({error:{code:'23505'}});
          }
          rows[table]!.push({...write,id:'saved'});
        }
        const matched = rows[table]!.filter(r=>filters.every(([k,v])=>r[k]===v));
        return resolve({data: single ? matched[0] : matched});
      },
    };
    return q;
  }};
  const run = (props: any = {}) => preparePayoutSchedule(db,'actor',{...request,action:'preview',...props});
  const save = async () => {
    const preview = await run();
    expect(preview.status).toBe(200);
    return run({action:'prepare',version:(preview.body as any).version});
  };
  return { rows, state, features, run,save };
}

describe('Admin payout schedule preparation', () => {
  it('previews and creates one pending schedule from signed terms, ignores caller amounts and preserves the enrollment',async()=>{
    const { run,rows }=fixture();
    const before = structuredClone(rows.program_enrollments);
    const preview = await run();
    expect(rows.payout_schedules).toEqual([]);
    const input = {action:'prepare',version:(preview.body as any).version,increment_1_cents:1,increment_1_status:'approved'};
    expect((await run(input)).status).toBe(201);
    expect((await run(input)).body).toMatchObject({existing:true,schedule_id:'saved'});
    expect(rows.payout_schedules).toHaveLength(1);
    expect(rows.payout_schedules![0]).toMatchObject({program_holder_id:holder,program_id:'trade',user_id:'learner',
      enrollment_id:enrollment,total_payout_cents:159725,increment_1_cents:61750,increment_2_cents:97975,
      increment_1_status:'pending',increment_2_status:'pending'});
    expect(rows.program_enrollments).toEqual(before);
    expect(rows.program_holder_payout_transactions).toEqual([]);
  });
  it('requires authorization, valid identifiers and an explicit action',async()=>{
    const {run,rows}=fixture();
    expect((await run({action:'release'})).status).toBe(400);
    expect((await run({enrollment_id:'bad'})).status).toBe(400);
    rows.profiles![0].role='staff';
    expect((await run()).status).toBe(403);
    expect(rows.payout_schedules).toEqual([]);
  });
  it('uses a documented up-front exception without inventing a second amount',async()=>{
    const {features,save,rows}=fixture();
    delete features.payment_addendum;
    features.compensation_terms={effective_status:'signed',per_student_total_cents:125000,start_installment_cents:125000,completion_installment_cents:0};
    expect((await save()).status).toBe(201);
    expect(rows.payout_schedules![0]).toMatchObject({increment_2_cents:0,increment_2_status:'not_applicable'});
  });
  it('requires a fresh preview if assigned terms change',async()=>{
    const {run,features,rows}=fixture();
    const old=await run();
    features.payment_addendum.paragraphs=['Amended terms'];
    rows.license_agreement_acceptances![0].document_version=paymentAddendum(features,holder)!.version;
    expect((await run({action:'prepare',version:(old.body as any).version})).status).toBe(409);
    expect(rows.payout_schedules).toEqual([]);
  });
  for(const [name, mutate] of Object.entries({
    'unsigned MOU':(r:any)=>r.program_holders[0].mou_signed=false,
    'outdated signature':(r:any)=>r.license_agreement_acceptances[0].document_version='old',
    'wrong signer':(r:any)=>r.license_agreement_acceptances[0].user_id='other',
    'different program':(r:any)=>r.program_holder_programs[0].program_id='other',
    'regional coordinator':(r:any)=>r.program_holder_programs[0].role_in_program='regional_site_coordinator',
    'reassigned learner':(r:any)=>r.program_enrollments[0].program_holder_id='other',
    'conflicting learner IDs':(r:any)=>r.program_enrollments[0].student_id='other',
    'QA account':(r:any)=>r.profiles[1].email='fixture@qa.invalid',
    'revoked assignment':(r:any)=>r.program_enrollments[0].revoked_at='2026-09-01',
    'paid enrollment':(r:any)=>r.program_enrollments[0].payout_status='paid',
    'voided enrollment':(r:any)=>r.program_enrollments[0].payout_status='voided',
    'manual payment':(r:any)=>r.program_holders[0].features.student_payment_review={students:[{enrollment_id:enrollment}]},
    'previous transfer':(r:any)=>r.program_holder_payout_transactions.push({enrollment_id:enrollment}),
    'unallocated total':(r:any)=>r.program_holders[0].features={compensation:{model:'fixed_amount_per_funded_student',amount_cents:100}},
    'incorrect split':(r:any)=>r.program_holders[0].features.payment_addendum.total_cents=2,
  })) it('avoids a new schedule for '+name,async()=>{
    const {rows,run}=fixture(); mutate(rows);
    expect((await run()).status).toBe(409);
    expect(rows.payout_schedules).toEqual([]);
  });
  it('surfaces unavailable financial records without a write',async()=>{
    const {state,run,rows}=fixture();
    for (const table of Object.keys(rows)) {
      state.error=table;
      expect((await run()).status).toBe(503);
    }
    expect(rows.payout_schedules).toEqual([]);
  });
  it('returns the same schedule on a matching concurrent insert and refuses mismatches', async()=>{
    const a=fixture(), b=fixture();
    a.state.conflict='learner'; b.state.conflict='different';
    expect((await a.save()).body).toMatchObject({existing:true,schedule_id:'raced'});
    expect((await b.save()).status).toBe(409);
    expect(b.rows.payout_schedules).toHaveLength(1);
  });
});
