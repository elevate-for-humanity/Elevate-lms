import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const file = process.env.PARIS_MAIL_SOURCE || 'lib/email/paris-mail.ts';
function harness({boxes, copies = [], allowed = true, lookupError = false}) {
  const messages = copies.map((m, i) => ({id:'in-'+i, direction:'inbound', status:'received', ...m}));
  const sent = [];
  class Query {
    constructor(table) { this.table=table; this.filters=[]; this.mode='read'; }
    select(_fields, options) { this.count=!!options?.head; return this; }
    eq(key,value) { this.filters.push(row=>row[key]===value); return this; }
    in(key,values) { this.filters.push(row=>values.includes(row[key])); return this; }
    ilike() { return this; }
    order() { return this; }
    limit() { return this; }
    update(patch) { this.mode='update'; this.patch=patch; return this; }
    insert(row) { this.mode='insert'; this.row=row; return this; }
    async execute() {
      if (lookupError && this.table==='communication_email_messages' && this.mode==='read') return {data:null,error:{message:'offline'}};
      const rows = this.table==='communication_email_mailboxes' ? boxes : this.table==='communication_email_messages' ? messages : [];
      if(this.mode==='insert') {
        if(messages.some(m=>m.inbound_event_id===this.row.inbound_event_id))return {data:null,error:{code:'23505'}};
        const record={id:'out-'+messages.length,...this.row};messages.push(record);return {data:record,error:null};
      }
      const found=rows.filter(row=>this.filters.every(f=>f(row)));
      if(this.mode==='update') for(const row of found)Object.assign(row,this.patch);
      return {data:this.count?null:found,count:found.length,error:null};
    }
    async maybeSingle(){const r=await this.execute();return {...r,data:Array.isArray(r.data)?r.data[0]??null:r.data};}
    single(){return this.maybeSingle();}
    then(resolve,reject){return this.execute().then(resolve,reject);}
  }
  const db={from:table=>new Query(table)};
  const source=stripTypeScriptTypes(readFileSync(file,'utf8').replace(/^import .*;\n/gm,'')).replace(/^export /gm,'');
  const context=vm.createContext({
    requireAdminClient:async()=>db, notifyParisMailResult:async()=>{},
    sendEmail:async value=>{sent.push(value);return {success:true,data:{messageId:'provider-1'}};},
    parseEmailList:value=>[value], textToEmailHtml:value=>value,
    canParisRespond:()=>allowed, emailLikeLiteral:value=>value,
    inboundDeliveryRecipients:p=>p.envelopeRecipients, console,
  });
  vm.runInContext(source,context);
  return {run:p=>context.respondToParisMail(p),sent,messages};
}
const admission={id:'admission',address:'admissions@elevateforhumanity.org',active:true,paris_enabled:true};
const application={id:'application',address:'applications@elevateforhumanity.org',active:true,paris_enabled:true};
const mail=(recipients=[application.address])=>({from:'applicant@example.test',subject:'Application question',text:'Hello',eventId:'event-1',envelopeRecipients:recipients});
const copy=box=>({thread_id:'thread-'+box.id,inbound_event_id:'event-1:'+box.id});
test('enabled inbox and replay cannot authorize outbound mail', async () => {
  const h = harness({boxes:[admission,application], copies:[copy(application)]});
  for (const message of [mail(), mail(), {...mail(), approved: true}]) {
    assert.equal((await h.run(message)).reason, 'owner_approval_required');
  }
  assert.equal(h.sent.length, 0);
  assert.equal(h.messages.length, 1);
});
test('subject-only and quoted acknowledgments never start an interview', async () => {
  const h = harness({boxes:[admission], copies:[copy(admission)]});
  for (const text of ['', 'Received', 'Thanks!\nOn Friday someone wrote:\n> question']) {
    const result = await h.run({...mail([admission.address]), subject: 'Received', text});
    assert.equal(result.reason, 'no_substantive_text');
  }
  assert.equal(h.sent.length, 0);
  assert.equal(h.messages.length, 1);
});
test('unaddressed enabled inbox cannot answer a delivery',async()=>{
  const h=harness({boxes:[admission],copies:[copy(admission)]});
  assert.equal((await h.run(mail())).reason,'not_enabled');assert.equal(h.sent.length,0);
});
test('disabled inbox cannot answer',async()=>{
  const h=harness({boxes:[{...application,paris_enabled:false}],copies:[copy(application)]});
  assert.equal((await h.run(mail())).reason,'not_enabled');assert.equal(h.sent.length,0);
});
test('filtered first copy does not hide another received addressed copy',async()=>{
  const h=harness({boxes:[admission,application],copies:[copy(application)]});
  assert.equal((await h.run(mail([admission.address,application.address]))).reason,'owner_approval_required');
  assert.equal(h.sent.length,0);
});
test('unconfirmed storage and absent copies cannot trigger a reply',async()=>{
  for(const copies of [[],[{...copy(application),status:'pending'}]]) {
    const h=harness({boxes:[application],copies});
    assert.equal((await h.run(mail())).reason,'filtered');assert.equal(h.sent.length,0);
  }
});
test('storage lookup failure is surfaced without sending',async()=>{
  const h=harness({boxes:[application],lookupError:true});
  await assert.rejects(h.run(mail()),/PARIS inbound message lookup unavailable/);assert.equal(h.sent.length,0);
});
test('automated or internal mail does not send',async()=>{
  const h=harness({boxes:[application],copies:[copy(application)],allowed:false});
  assert.equal((await h.run(mail())).reason,'automated_or_internal');assert.equal(h.sent.length,0);
});
