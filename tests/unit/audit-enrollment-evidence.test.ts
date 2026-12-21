import { describe,it,expect,vi } from 'vitest';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/supabase/admin',()=>({}));
import { checkApprenticeshipEligibility } from '@/lib/hours/get-approved-hours';
import { summarizePartnerModules } from '@/lib/lms/partner-module-evidence';

const program = { slug:'barber', enrollmentId:'en', min_ojl_hours:100,min_rti_hours:10 };
const approval = {student_id:'u', enrollment_id:'en', status:'approved', hours_approved:10, hours_requested:10, reviewer_id:'staff', reviewed_at:'now'};
const hours = {user_id:'u',program_slug:'barber',source_type:'ojl',status:'approved',hours_claimed:90};
const enroll = {id:'en',program_slug:'barber',user_id:'u'};
const legacy = {apprentice_id:'a',status:'approved',source_type:'in_state_barber_school',hours_accepted:10};
function run(overrides:Record<string,unknown[]> = {}) {
  const rows:Record<string,any[]> = {
    hour_entries:[hours,{...hours,source_type:'rti',hours_claimed:10},{...hours,category:'transfer',hours_claimed:55}],
    program_enrollments:[enroll],transfer_hour_requests:[approval],
    apprentices:[{id:'a',status:'active',user_id:'u',enrollment_id:'en'}],
    hour_transfer_requests:[legacy], ...overrides
  };
  const db = { from(t:string){
    let d = rows[t];
    return {select(){return this},order(){return this},
      eq(k:string,v:string){ d=d.filter(r=>r[k]===v); return this; },
      in(k:string,v:string[]){ d=d.filter(r=>v.includes(r[k]));return this; },
      async range(){return {data:d}},async maybeSingle(){return {data:d[0]}}
    };
  }};
  return checkApprenticeshipEligibility(db as any,'u',program);
}
describe('enrollment evidence',()=>{
 it('adds scoped staff credit once without paying it as worked time',async()=>{
  const result=await run();
  expect(result.eligible).toBe(true);
  expect(result.evidence.approvedHours).toEqual({ojl:90,rti:10,transferredOjl:10,transferredRti:0});
 });
 it.each([{enrollment_id:'other'},{student_id:'other'},{status:'pending'},{reviewer_id:null},{hours_approved:12},{hours_approved:0}])('does not grant invalid OJL credit %j',async bad=>{
   expect((await run({transfer_hour_requests:[{...approval,...bad}]})).eligible).toBe(false);
 });
 it('prioritizes the verified snapshot even if it is zero',async()=>{
   const result=await run({program_enrollments:[{...enroll,transfer_hours_verified:true,transfer_hours:0}]});
   expect(result.eligible).toBe(false);
   expect(result.evidence.approvedHours.transferredOjl).toBe(0);
 });
 it('never applies RTI to the OJL minimum',async()=>{
   const result=await run({hour_entries:[hours],transfer_hour_requests:[]});
   expect(result.blockingReasons).toEqual(['OJL hours: 90 of 100 required (10 remaining)']);
   expect(result.evidence.approvedHours.transferredRti).toBe(10);
 });
 it('rejects mismatched owners',async()=>{
   await expect(run({program_enrollments:[{...enroll,user_id:'other',student_id:'u'}]})).rejects.toThrow('mismatch');
 });
 it('requires distinct partner modules',()=>{
   const m={id:'a',title:'First',partner_name:'School'};
   const p={module_id:'a',status:'approved'};
   const result=summarizePartnerModules([m,{...m,id:'b'}],[p,p,{module_id:'b',status:'pending'}]);
   expect(result.total_approved).toBe(1);
   expect(result.pending_modules[0]).toMatchObject({id:'b',status:'pending'});
 });
});
