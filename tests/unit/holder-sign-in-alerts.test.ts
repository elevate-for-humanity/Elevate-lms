import {test, vi} from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn() }));
import assert from 'node:assert/strict';
import { enqueueHolderStudentSignInAlerts, HOLDER_SIGN_IN_SMS } from '@/lib/notifications/holder-sign-in-alerts';
const candidate={holder_id:'holder',recipient_id:'recipient',learner_id:'learner',student_name:'Private Learner',sign_in_at:'2026-12-28T14:25:00Z',email:'holder@example.invalid',phone:'+15555550100',email_enabled:true,sms_enabled:true};
function fixture(rows: Array<typeof candidate>) {
  const records={notifications:new Map<string, any>(),notification_outbox:new Map<string, any>(),interoffice_sms_outbox:new Map<string, any>()};
  const db={rpc:async(name: string)=>{assert.equal(name,'holder_student_sign_in_candidates');return {data:rows}},from(table: keyof typeof records){return {
    upsert(row: Record<string, any>,{onConflict,ignoreDuplicates}: {onConflict: string;ignoreDuplicates: boolean}){assert.equal(ignoreDuplicates,true);const m=records[table],key=row[onConflict];let data=[]; if(!m.has(key)){const stored={...row,id:table+'-'+m.size};m.set(key,stored);data=[stored]};return table==='notifications'?{select:async()=>({data})}:Promise.resolve({data});},
    select(){let uid = '',key = '';const chain={eq(field: string,val: string){if(field==='user_id')uid=val;if(field==='idempotency_key')key=val;return chain;},async single(){const row=records.notifications.get(key);assert.equal(row.user_id,uid);return {data:row}}};return chain;}
  }}};
  return {db: db as unknown as Parameters<typeof enqueueHolderStudentSignInAlerts>[0],records};
}
test('both channels; replay never duplicates; no learner identity in external messages',async()=>{const {db,records}=fixture([candidate]);await enqueueHolderStudentSignInAlerts(db);await enqueueHolderStudentSignInAlerts(db);assert.deepEqual(Object.values(records).map(x=>x.size),[1,1,1]);assert.equal([...records.interoffice_sms_outbox.values()][0].message,HOLDER_SIGN_IN_SMS);assert(!JSON.stringify([...records.notification_outbox.values(),...records.interoffice_sms_outbox.values()]).includes('Private Learner'));});
test('email only',async()=>{const {db,records}=fixture([{...candidate,sms_enabled:false}]);await enqueueHolderStudentSignInAlerts(db);assert.deepEqual(Object.values(records).map(x=>x.size),[1,1,0]);});
test('sms only',async()=>{const {db,records}=fixture([{...candidate,email_enabled:false}]);await enqueueHolderStudentSignInAlerts(db);assert.deepEqual(Object.values(records).map(x=>x.size),[1,0,1]);});
test('no consent, no queue',async()=>{const {db,records}=fixture([{...candidate,email_enabled:false,sms_enabled:false}]);await enqueueHolderStudentSignInAlerts(db);assert.deepEqual(Object.values(records).map(x=>x.size),[0,0,0]);});
test('new sign in is new event',async()=>{const {db,records}=fixture([candidate,{...candidate,sign_in_at:'2026-12-28T14:26:00Z'}]);await enqueueHolderStudentSignInAlerts(db);assert.deepEqual(Object.values(records).map(x=>x.size),[2,2,2]);});
