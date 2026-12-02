import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ db:vi.fn(), store:vi.fn(async (_db: unknown, _event: unknown) => {}) }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv:vi.fn(async () => {}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient:mocks.db }));
vi.mock('@/lib/phone/sms-inbound', () => ({ storeSmsEvent:mocks.store }));
import { twilioSmsWebhook } from '@/lib/phone/twilio-sms-webhook';
import { TWILIO_SMS_WEBHOOK } from '@/lib/phone/twilio';
const account='AC'+'a'.repeat(32), sid='SM'+'b'.repeat(32), token='test-token';
function request(extra: Record<string,string>={}, status=false) {
  const params=new URLSearchParams({ AccountSid:account,MessageSid:sid,From:'+13175550100',To:'+14632401404',Body:'Hello',...extra });
  const url=TWILIO_SMS_WEBHOOK+(status?'/status':'');
  const signature=createHmac('sha1',token).update(url+[...params.keys()].sort().map(key=>key+params.get(key)).join('')).digest('base64');
  return new Request(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','X-Twilio-Signature':signature},body:params.toString()});
}
beforeEach(()=> { vi.clearAllMocks(); vi.stubEnv('TWILIO_ACCOUNT_SID',account);vi.stubEnv('TWILIO_AUTH_TOKEN',token); });
afterEach(()=>vi.unstubAllEnvs());
function statusDatabase(options: { message?: Record<string, any>; logs?: Record<string, any>[];
  beforeWrite?: (table: string, rows: Record<string, any>[]) => void } = {}) {
  const tables: Record<string, Record<string, any>[]> = {
    communication_sms_messages: options.message ? [{ provider_message_id: sid, ...options.message }] : [],
    delivery_logs: (options.logs || []).map(row => ({ provider_message_id: sid, ...row })),
  };
  const writes: { table: string; patch: Record<string, any> }[] = [];
  mocks.db.mockResolvedValue({ from(table: string) {
    let patch: Record<string, any> | undefined;
    const filters: ((row: Record<string, any>) => boolean)[] = [];
    const execute = () => {
      if (patch) options.beforeWrite?.(table, tables[table]);
      const matching = tables[table].filter(row => filters.every(test => test(row)));
      if (patch) { writes.push({ table, patch }); matching.forEach(row => Object.assign(row, patch)); }
      return { data: structuredClone(matching), error: null };
    };
    const chain: any = {
      select: () => chain,
      eq: (key: string, value: any) => { filters.push(row => key === 'metadata'
        ? JSON.stringify(row[key]) === value : row[key] === value); return chain; },
      is: (key: string, value: any) => { filters.push(row => row[key] == value); return chain; },
      in: (key: string, values: any[]) => { filters.push(row => values.includes(row[key])); return chain; },
      update: (value: Record<string, any>) => { patch = value; return chain; },
      limit: () => chain,
      maybeSingle: async () => { const result = execute(); return { ...result, data: result.data[0] || null }; },
      then: (resolve: any, reject: any) => Promise.resolve().then(execute).then(resolve, reject),
    };
    return chain;
  } });
  return { tables, writes };
}
describe('signed SMS delivery to the existing inbox',()=>{
  it('rejects unsigned and other-account callbacks before reading the database',async()=>{
    expect((await twilioSmsWebhook(new Request(TWILIO_SMS_WEBHOOK,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'Body=Hello'}))).status).toBe(403);
    expect((await twilioSmsWebhook(request({AccountSid:'AC'+'d'.repeat(32)}))).status).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it('maps an authenticated incoming picture to the configured number and stable receipt ID',async()=>{
    const chain:any={select:()=>chain,eq:vi.fn(()=>chain),maybeSingle:async()=>({data:{id:'number'}})};
    mocks.db.mockResolvedValue({from:()=>chain});
    const media='ME'+'c'.repeat(32);
    expect((await twilioSmsWebhook(request({NumMedia:'1',MediaUrl0:`https://api.twilio.com/2010-04-01/Accounts/${account}/Messages/${sid}/Media/${media}`,MediaContentType0:'image/jpeg'}))).status).toBe(200);
    const event=mocks.store.mock.calls[0][1] as any;
    expect(event.data.id).toBe(`twilio:${sid}`);
    expect(event.data.payload.media).toEqual([{kind:'twilio',sid:media,contentType:'image/jpeg'}]);
    expect(chain.eq).toHaveBeenCalledWith('provider','twilio');
  });
  it('requests retry when a delivery receipt arrives before its acceptance record',async()=>{
    statusDatabase();
    expect((await twilioSmsWebhook(request({MessageStatus:'delivered'},true),true)).status).toBe(503);
  });
  it('does not downgrade a delivered message when a late sent callback arrives',async()=>{
    const { tables, writes } = statusDatabase({ message: {id:'message',status:'delivered'} });
    expect((await twilioSmsWebhook(request({MessageStatus:'sent'},true),true)).status).toBe(204);
    expect(tables.communication_sms_messages[0].status).toBe('delivered');
    expect(writes).toEqual([]);
  });
  it('retains a signed failure code and receipt time without storing arbitrary provider text', async () => {
    const { tables } = statusDatabase({ message: { id:'message', status:'sent' },
      logs: [{ id:'log', status:'sent', metadata:{ provider:'twilio', message_length:5 }, sent_at:'2026-12-01T01:00:00Z' }] });
    const before = Date.now();
    expect((await twilioSmsWebhook(request({ MessageStatus:'undelivered', ErrorCode:'30034',
      ErrorMessage:'private recipient +15555550123' }, true), true)).status).toBe(204);
    expect(tables.communication_sms_messages[0].error_message).toContain('30034');
    const log = tables.delivery_logs[0];
    expect(log.status).toBe('failed');
    expect(log.metadata).toMatchObject({ provider:'twilio', message_length:5, providerStatus:'undelivered', providerErrorCode:'30034' });
    expect(Date.parse(log.metadata.statusCallbackReceivedAt)).toBeGreaterThanOrEqual(before);
    expect(log.sent_at).toBe('2026-12-01T01:00:00Z');
    expect(JSON.stringify(tables)).not.toContain('private recipient');
  });
  it.each(['recipient@example.com', '1234567', '-1', '0'])('does not persist invalid provider code %s', async code => {
    const { tables } = statusDatabase({ logs: [{ id:'log', status:'pending', metadata:null }] });
    expect((await twilioSmsWebhook(request({ MessageStatus:'failed', ErrorCode:code }, true), true)).status).toBe(204);
    expect(tables.delivery_logs[0].metadata.providerErrorCode).toBeNull();
    expect(tables.delivery_logs[0].error_message).toBe('Twilio reported a delivery failure.');
  });
  it('preserves sent status and timestamp when queued callbacks arrive out of order', async () => {
    const { tables, writes } = statusDatabase({ message:{ id:'message', status:'sent' },
      logs:[{ id:'log', status:'sent', sent_at:'2026-12-01T01:00:00Z', metadata:{ providerStatus:'sent' } }] });
    expect((await twilioSmsWebhook(request({ MessageStatus:'queued' }, true), true)).status).toBe(204);
    expect(tables.communication_sms_messages[0].status).toBe('sent');
    expect(tables.delivery_logs[0].status).toBe('sent');
    expect(writes).toEqual([]);
  });
  it('distinguishes queue acceptance from actual delivery and keeps terminal receipt immutable', async () => {
    const { tables, writes } = statusDatabase({ logs:[{ id:'log', status:'pending', metadata:{} }] });
    for (const status of ['accepted', 'queued', 'sending']) {
      expect((await twilioSmsWebhook(request({ MessageStatus:status }, true), true)).status).toBe(204);
      expect(tables.delivery_logs[0].status).toBe('pending');
    }
    expect((await twilioSmsWebhook(request({ MessageStatus:'delivered' }, true), true)).status).toBe(204);
    const terminal = structuredClone(tables.delivery_logs[0]);
    const count = writes.length;
    for (const status of ['delivered', 'sent', 'failed'])
      expect((await twilioSmsWebhook(request({ MessageStatus:status, ErrorCode:'30034' }, true), true)).status).toBe(204);
    expect(tables.delivery_logs[0]).toEqual(terminal);
    expect(writes).toHaveLength(count);
  });
  it('requests retry instead of overwriting concurrently changed log metadata', async () => {
    let changed = false;
    const { tables } = statusDatabase({ logs:[{ id:'log', status:'pending', metadata:{ provider:'twilio' } }],
      beforeWrite(table, rows) { if (table === 'delivery_logs' && !changed) {
        changed = true; rows[0].metadata = { ...rows[0].metadata, supportCase:'case-1' };
      } } });
    expect((await twilioSmsWebhook(request({ MessageStatus:'delivered' }, true), true)).status).toBe(503);
    expect(tables.delivery_logs[0]).toMatchObject({ status:'pending', metadata:{ supportCase:'case-1' } });
    expect((await twilioSmsWebhook(request({ MessageStatus:'delivered' }, true), true)).status).toBe(204);
    expect(tables.delivery_logs[0]).toMatchObject({ status:'delivered', metadata:{ supportCase:'case-1', providerStatus:'delivered' } });
  });
  it('does not overwrite a terminal message received between read and write', async () => {
    const { tables } = statusDatabase({ message:{ id:'message', status:'sent' },
      beforeWrite(table, rows) { if (table === 'communication_sms_messages') rows[0].status='delivered'; } });
    expect((await twilioSmsWebhook(request({ MessageStatus:'failed', ErrorCode:'30034' }, true), true)).status).toBe(503);
    expect(tables.communication_sms_messages[0].status).toBe('delivered');
  });
});
