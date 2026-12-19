import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomBytes} from 'node:crypto';
const mock=vi.hoisted(()=>({admin:vi.fn(),notice:vi.fn(),hydrate:vi.fn()}));
vi.mock('@/lib/secrets',()=>({hydrateProcessEnv:mock.hydrate}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mock.admin}));
vi.mock('@/lib/phone/message-notifications',()=>({notifyAssignee:mock.notice}));
import {POST} from '@/apps/admin/app/api/internal/phone/voicemail/route';
const id='11111111-1111-4111-a111-111111111111';
let secret:string;
const pcm=Buffer.alloc(16000);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(Math.round(8000*Math.sin(i/40)),i);
const audio=Buffer.alloc(44+pcm.length);audio.write('RIFF');audio.writeUInt32LE(36+pcm.length,4);audio.write('WAVE',8);
audio.write('fmt ',12);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
audio.write('data',36);audio.writeUInt32LE(pcm.length,40);pcm.copy(audio,44);
const body={id,extension:'101',caller:'+13175550100',durationSeconds:2,createdAt:'2026-10-12T12:00:00Z',audioBase64:audio.toString('base64')};
function request(authorization=true){return new Request('https://example.invalid/api/internal/phone/voicemail',{method:'POST',headers:authorization?{Authorization:'Bearer '+secret}:{},body:JSON.stringify(body)});}
function database(extension:any={id:'extension',profile_id:'recipient',department:'Training'},failedTable=''){
 const writes:any[]=[];const upload=vi.fn().mockResolvedValue({error:null});
 const db={storage:{getBucket:vi.fn().mockResolvedValue({data:{public:false},error:null}),from:()=>({upload})},
 from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='phone_systems'?{id,status:'active',voicemail_enabled:true,admin_extension:'0'}:table==='communication_workspaces'?{id:'workspace'}:table==='communication_extensions'?extension:null,error:null}),
 upsert:(value:any)=>{writes.push({table,value});return q;},then:(resolve:any)=>Promise.resolve({error:table===failedTable?{code:'failed'}:null}).then(resolve)};return q;}};
 mock.admin.mockResolvedValue(db);return {writes,upload};
}
beforeEach(()=>{
 vi.clearAllMocks();secret=randomBytes(32).toString('base64url');
 vi.stubEnv('PBX_PROVISIONING_TOKEN',secret);vi.stubEnv('PBX_PHONE_SYSTEM_ID',id);vi.stubEnv('ELEVATE_RUNTIME_CONFIG_PROVIDER','google-secret-manager');
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).includes('metadata')?Response.json({access_token:'fixture-token'},{headers:{'Metadata-Flavor':'Google'}}):Response.json({results:[{alternatives:[{transcript:'Please return my call.'}]}]})));
});
describe('owned voicemail boundary',()=>{
 it('rejects unauthenticated ingestion before database or audio access',async()=>{
  expect((await POST(request(false))).status).toBe(401);expect(mock.admin).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
 });
 it('requires an assigned enabled recipient before storing or emailing audio',async()=>{
  const {upload}=database(null);expect((await POST(request())).status).toBe(404);expect(upload).not.toHaveBeenCalled();expect(mock.notice).not.toHaveBeenCalled();
 });
 it('persists private audio and the transcript before notifying its recipient',async()=>{
  const {writes,upload}=database();expect((await POST(request())).status).toBe(200);
  expect(upload).toHaveBeenCalledWith(id+'.wav',expect.any(Buffer),expect.objectContaining({contentType:'audio/wav'}));
  expect(writes.find(x=>x.table==='voicemails').value).toMatchObject({assigned_profile_id:'recipient',transcription:'Please return my call.',recording_url:'supabase://phone-voicemails/'+id+'.wav'});
  expect(mock.notice).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({profileId:'recipient',source:'voicemail',extension:'101',transcript:'Please return my call.'}),expect.anything());
 });
 it('does not send a notice after a lost voicemail write',async()=>{
  database(undefined,'voicemails');expect((await POST(request())).status).toBe(503);expect(mock.notice).not.toHaveBeenCalled();
 });
});

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe('non-delivering voicemail acceptance',()=>{
 it('verifies speech without storing audio, creating calls, or sending notices',async()=>{
  const {writes,upload}=database();
  const probe=new Request('https://example.invalid/api/internal/phone/voicemail',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({...body,validateOnly:true})});
  const response=await POST(probe);
  expect(await response.json()).toMatchObject({validated:true,transcriptAvailable:true});
  expect(writes).toHaveLength(0);expect(upload).not.toHaveBeenCalled();expect(mock.notice).not.toHaveBeenCalled();
 });
 it('reports a stable speech permission error without exposing provider bodies',async()=>{
  database();
  vi.mocked(fetch).mockImplementation(async(url:any)=>String(url).includes('metadata')?Response.json({access_token:'fixture-token'},{headers:{'Metadata-Flavor':'Google'}}):new Response('private provider details',{status:403}));
  const probe=new Request('https://example.invalid/api/internal/phone/voicemail',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({...body,validateOnly:true})});
  const response=await POST(probe);expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({code:'speech_http_403'});
  expect(mock.notice).not.toHaveBeenCalled();
 });
 it('persists the voicemail without a transcript when Speech is unavailable',async()=>{
  const {writes,upload}=database();
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  vi.mocked(fetch).mockImplementation(async(url:any)=>String(url).includes('metadata')?Response.json({access_token:'fixture-token'},{headers:{'Metadata-Flavor':'Google'}}):new Response('private provider details',{status:403}));
  try{
   const response=await POST(request());
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({saved:true,transcriptAvailable:false});
   expect(log).toHaveBeenCalledWith('phone_voicemail_transcription_deferred',{reason:'speech_http_403'});
   expect(upload).toHaveBeenCalled();
   expect(writes.find((write:any)=>write.table==='voicemails')?.value).toMatchObject({transcription:null});
   expect(mock.notice).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({awaitingTranscript:true,extension:'101',summary:expect.stringContaining('temporarily unavailable')}),expect.anything());
   expect(JSON.stringify(log.mock.calls)).not.toContain('private provider details');
  }finally{log.mockRestore();}
 });
 it('defers transcription on a bounded identity failure without recording provider details or PBX credentials',async()=>{
  database();
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  vi.mocked(fetch).mockResolvedValueOnce(new Response('private provider details',{status:403}));
  try{
   const response=await POST(request());
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({saved:true,transcriptAvailable:false});
   expect(log).toHaveBeenCalledWith('phone_voicemail_transcription_deferred',{reason:'voice_identity_unavailable'});
   expect(JSON.stringify(log.mock.calls)).not.toContain('private provider details');
   expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
  }finally{log.mockRestore();}
 });
 it('uses the Cloud Run metadata host and sends only WAV PCM data as LINEAR16',async()=>{
  database();
  const probe=new Request('https://example.invalid/api/internal/phone/voicemail',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({...body,validateOnly:true})});
  const response=await POST(probe);
  expect(response.status).toBe(200);
  const calls=vi.mocked(fetch).mock.calls;
  expect(String(calls[0][0])).toBe('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token');
  const speechBody=JSON.parse(String((calls[1][1] as any).body));
  expect(speechBody.config).toMatchObject({encoding:'LINEAR16',sampleRateHertz:8000});
  expect(Buffer.from(speechBody.audio.content,'base64')).toEqual(pcm);
 });
 it('redacts unexpected exception messages from voicemail diagnostics',async()=>{
  database();
  mock.admin.mockRejectedValueOnce(new Error('private database connection details'));
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
   const response=await POST(request());
   expect(response.status).toBe(503);
   expect(log).toHaveBeenCalledWith('phone_voicemail_processing_failed',{reason:'unexpected_failure'});
   expect(JSON.stringify(log.mock.calls)).not.toContain('private database connection details');
  }finally{log.mockRestore();}
 });
});
