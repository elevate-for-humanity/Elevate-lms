import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {timingSafeEqual,randomBytes} from 'node:crypto';
import {usesGooglePhoneBindings} from '../lib/phone/runtime-authority.ts';
const source=readFileSync(new URL('../apps/admin/app/api/internal/phone/voicemail/route.ts',import.meta.url),'utf8');
const executable=stripTypeScriptTypes(source.replace(/^import .*;\n/gm,'')).replace(/^export /gm,'');
const id='11111111-1111-4111-a111-111111111111';
// Real bounded WAV: 8 kHz mono PCM16 with fmt/data chunks. The route
// extracts the PCM data chunk for Google Speech LINEAR16 and rejects a
// header-only WAV as speech_audio_unsupported (validateOnly then 503s).
const pcm=Buffer.alloc(16000);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(Math.round(8000*Math.sin(i/40)),i);
const audio=Buffer.alloc(44+pcm.length);audio.write('RIFF');audio.writeUInt32LE(36+pcm.length,4);audio.write('WAVE',8);
audio.write('fmt ',12);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
audio.write('data',36);audio.writeUInt32LE(pcm.length,40);pcm.copy(audio,44);
test('phone-specific Google authority works through real non-delivering voicemail handler',async()=>{
  const previous={...process.env},originalFetch=globalThis.fetch;
  const token=randomBytes(32).toString('base64url');
  try{
    process.env.PBX_RUNTIME_CONFIG_PROVIDER='google-secret-manager';
    delete process.env.ELEVATE_RUNTIME_CONFIG_PROVIDER;
    process.env.PBX_PROVISIONING_TOKEN=token;process.env.PBX_PHONE_SYSTEM_ID=id;
    let writes=0,notices=0,dbReads=0;
    const db={from(table){dbReads++;const query={select(){return query;},eq(){return query;},
      async maybeSingle(){return {data:table==='phone_systems'?{id,status:'active',voicemail_enabled:true}:
        table==='communication_workspaces'?{id:'workspace'}:table==='communication_extensions'?{id:'extension',profile_id:'recipient'}:null,error:null};},
      upsert(){writes++;return query;}};return query;}};
    // Cloud Run metadata host (route changed in #3378 from the PBX VM's
    // 169.254.169.254); identity response must carry Metadata-Flavor.
    globalThis.fetch=async url=>String(url).includes('metadata.google.internal')
      ?Response.json({access_token:'test-identity'},{headers:{'Metadata-Flavor':'Google'}})
      :Response.json({results:[{alternatives:[{transcript:'Please return my call.'}]}]});
    const POST=new Function('NextResponse','timingSafeEqual','hydrateProcessEnv','requireAdminClient','notifyAssignee','usesGooglePhoneBindings',`${executable}\nreturn POST;`)(
      Response,timingSafeEqual,async()=>{},async()=>db,async()=>{notices++;},usesGooglePhoneBindings);
    const request=secret=>new Request('https://example.test/api/internal/phone/voicemail',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({id,extension:'0',caller:'unknown',durationSeconds:2,createdAt:new Date().toISOString(),audioBase64:audio.toString('base64'),validateOnly:true})});
    const result=await POST(request(token));
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{validated:true,transcriptAvailable:true});
    assert.equal(writes,0);assert.equal(notices,0);assert.ok(dbReads>0);
    dbReads=0;assert.equal((await POST(request('invalid'))).status,401);assert.equal(dbReads,0);
    delete process.env.PBX_RUNTIME_CONFIG_PROVIDER;
    assert.equal((await POST(request(token))).status,503);assert.equal(dbReads,0);
  }finally{
    for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];
    Object.assign(process.env,previous);globalThis.fetch=originalFetch;
  }
});
test('explicit phone provider takes precedence while whole-service Google remains compatible',()=>{
  assert.equal(usesGooglePhoneBindings({ELEVATE_RUNTIME_CONFIG_PROVIDER:'google-secret-manager'}),true);
  assert.equal(usesGooglePhoneBindings({PBX_RUNTIME_CONFIG_PROVIDER:'legacy',ELEVATE_RUNTIME_CONFIG_PROVIDER:'google-secret-manager'}),false);
  assert.equal(usesGooglePhoneBindings({}),false);
});
