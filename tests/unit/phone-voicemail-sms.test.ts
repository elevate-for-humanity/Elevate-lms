import {beforeEach,expect,it,vi} from 'vitest';
import {phoneRoutingDatabase} from '../fixtures/phone-routing-database';
const m=vi.hoisted(()=>({sms:vi.fn(),email:vi.fn(),push:vi.fn(),delivery:vi.fn(),claims:new Set<string>()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/notifications/push-service',()=>({PushNotificationService:class{sendToUserWithDatabase=m.push;}}));
vi.mock('@/lib/phone/notification-delivery',()=>({phoneNotificationKind:(input:any)=>input.source==='voicemail'&&input.awaitingTranscript&&!input.transcript?.trim()?'voicemail_recording':input.source||'paris',deliverPhoneNotification:async(db:any,id:any,send:any)=>{m.delivery(id);const key=JSON.stringify(id);if(m.claims.has(key))return 'duplicate';m.claims.add(key);return (await send()).accepted?'accepted':'review_required';}}));
vi.mock('@/lib/email/sendgrid',()=>({sendEmail:m.email}));
vi.mock('@/lib/notifications/sms',()=>({sendSMS:m.sms}));
import {notifyAssignee,phoneSmsBody} from '@/lib/phone/message-notifications';
const prefs={email_missed_calls:false,sms_missed_calls:true,sms_phone:'+13179562748',push_enabled:false};
function db(preferences=prefs,email:string|null=null){return{from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='communication_extensions'?null:table==='profiles'?{full_name:'Owner',email}:preferences,error:null})};return q;}};}
beforeEach(()=>{vi.clearAllMocks();m.claims.clear();m.push.mockResolvedValue(1);m.sms.mockResolvedValue({success:true,messageId:'SM1'});m.email.mockResolvedValue({success:true,data:{messageId:'email1'}});});
function sharedAdminFixture(ambiguous=false){
 return phoneRoutingDatabase({
  communication_workspaces:[{id:'platform',phone_system_id:'system'},{id:'team',phone_system_id:'system'}],
  communication_extensions:[{id:'operator',workspace_id:'platform',extension:'100',enabled:true,profile_id:'admin'},
   ...(ambiguous?[{id:'duplicate',workspace_id:'team',extension:'100',enabled:true,profile_id:'other-admin'}]:[])],
  profiles:[{id:'holder',full_name:'Holder',email:null},{id:'admin',full_name:'Admin',email:null}],
  notification_preferences:[{user_id:'holder',...prefs},{user_id:'admin',...prefs}],
 });
}
it('sends the oversight copy to the unique operator across multiple workspaces',async()=>{
 const {db}=sharedAdminFixture();
 await notifyAssignee(db,{profileId:'holder',taskId:'vm',caller:'unknown',urgency:'normal',source:'voicemail'},{id:'system',admin_extension:'100'});
 expect(new Set(m.delivery.mock.calls.map(([identity])=>identity.profileId))).toEqual(new Set(['holder','admin']));
 expect(m.sms).toHaveBeenCalledTimes(2);
});
it('retains the assigned holder notice while refusing an ambiguous admin copy',async()=>{
 const {db}=sharedAdminFixture(true);
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 try{
  await notifyAssignee(db,{profileId:'holder',taskId:'vm',caller:'unknown',urgency:'normal',source:'voicemail'},{id:'system',admin_extension:'100'});
  expect(m.delivery.mock.calls.map(([identity])=>identity.profileId)).toEqual(['holder']);
  expect(log).toHaveBeenCalledWith('phone_admin_recipient_unavailable');
 }finally{log.mockRestore();}
});
it('texts the caller number, extension and voicemail transcript',async()=>{
 await notifyAssignee(db(),{profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail',extension:'0',transcript:'Hi,  please call me about   enrollment.'},{id:'system'});
 expect(m.sms).toHaveBeenCalledTimes(1);
 const [to,body]=m.sms.mock.calls[0];
 expect(to).toBe('+13179562748');
 expect(body).toContain('Elevate voicemail');
 expect(body).toContain('From: +13175550100 · Ext 0');
 expect(body).toContain('Message: "Hi, please call me about enrollment."');
 expect(body).toMatch(/Listen\/reply: https:\/\//);
 expect(m.delivery).toHaveBeenCalledWith(expect.objectContaining({channel:'sms',kind:'voicemail'}));
});
it('falls back to the summary when no speech was transcribed',()=>{
 expect(phoneSmsBody({caller:'unknown',urgency:'normal',source:'voicemail',summary:'No speech was detected.'},'https://x')).toContain('Summary: "No speech was detected."');
});
it('clips long transcripts so the text stays deliverable',()=>{
 const body=phoneSmsBody({caller:'+13175550100',urgency:'urgent',source:'voicemail',transcript:'a'.repeat(2000)},'https://x');
 expect(body.startsWith('URGENT Elevate voicemail')).toBe(true);
 expect(body.length).toBeLessThan(600);
});
it('a provider rejection is flagged for review instead of reported as sent',async()=>{
 m.sms.mockResolvedValue({success:false});
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 await notifyAssignee(db(),{profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail'},{id:'system'});
 expect(m.delivery).toHaveBeenCalledWith(expect.objectContaining({channel:'sms'}));
 expect(log).toHaveBeenCalledWith(expect.stringContaining('requires review'));
});
it('alerts SMS-only recipients immediately and reserves a distinct transcript identity',async()=>{
 await notifyAssignee(db(),{profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail',awaitingTranscript:true},{id:'system'});
 expect(m.sms).toHaveBeenCalledTimes(1);expect(m.delivery).toHaveBeenCalledWith(expect.objectContaining({channel:'sms',kind:'voicemail_recording'}));
 await notifyAssignee(db(),{profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail',transcript:'Recovered script',transcriptUpdate:true},{id:'system'});
 await notifyAssignee(db(),{profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail',transcript:'Recovered script',transcriptUpdate:true},{id:'system'});
 expect(m.sms).toHaveBeenCalledTimes(2);expect(m.sms.mock.calls[1][1]).toContain('Recovered script');
});

it('alerts email-only recipients about a saved recording and sends one recovered transcript',async()=>{
 const database=db({...prefs,sms_missed_calls:false,email_missed_calls:true},'owner@example.invalid');
 const input={profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail' as const};
 await notifyAssignee(database,{...input,awaitingTranscript:true,summary:'Transcription is temporarily unavailable. Open the recording to listen.'},{id:'system'});
 expect(m.email).toHaveBeenCalledTimes(1);expect(m.email.mock.calls[0][0].text).toContain('temporarily unavailable');
 await notifyAssignee(database,{...input,transcript:'Recovered transcript',transcriptUpdate:true},{id:'system'});
 await notifyAssignee(database,{...input,transcript:'Recovered transcript',transcriptUpdate:true},{id:'system'});
 expect(m.email).toHaveBeenCalledTimes(2);expect(m.email.mock.calls[1][0].text).toContain('Recovered transcript');
});

it('keeps one push across an outage and successful ingestion retry but sends both readable notices',async()=>{
 const database=db({...prefs,push_enabled:true,email_missed_calls:true},'owner@example.invalid');
 const input={profileId:'owner',taskId:'vm',caller:'+13175550100',urgency:'normal',source:'voicemail' as const};
 await notifyAssignee(database,{...input,awaitingTranscript:true},{id:'system'});
 await notifyAssignee(database,{...input,awaitingTranscript:false,transcript:'Recovered after retry'},{id:'system'});
 await notifyAssignee(database,{...input,awaitingTranscript:false,transcript:'Recovered after retry'},{id:'system'});
 expect(m.push).toHaveBeenCalledTimes(1);
 expect(m.sms).toHaveBeenCalledTimes(2);expect(m.email).toHaveBeenCalledTimes(2);
});
