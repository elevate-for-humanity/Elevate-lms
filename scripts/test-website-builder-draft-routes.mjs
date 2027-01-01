import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBrandKit, runAssetEngine, createAssetEngineDeps, fixtureBrandKit } from './lib/website-builder-asset-fixture.mjs';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const compile=(s,dep,returns)=>new Function('d',`const {${Object.keys(dep).join(',')}}=d;`+stripTypeScriptTypes(s).replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+`;return ${returns};`)(dep);
const generationResponse=compile(await read('lib/website-builder/generation-response.ts'),{LONG_JOB_DEADLINE_MS:285_000},'generationResponse');
const suppliedWebsiteContact=compile(await read('lib/tenant/footer-contact.ts'),{},'suppliedWebsiteContact');
const {validateFooterPresentationFields,suppliedFooterSocialLinks,suppliedFooterLogo}=compile(await read('lib/tenant/footer-presentation.ts'),{},'({validateFooterPresentationFields,suppliedFooterSocialLinks,suppliedFooterLogo})');
const validateFooterContactFields=compile(await read('lib/tenant/footer-contact.ts'),{},'validateFooterContactFields');
const validateHeroBackdropFields=compile(await read('lib/tenant/site-validation.ts'),{},'validateHeroBackdropFields');
const resolveSiteLinkGroups=compile(await read('lib/tenant/site-navigation.ts'),{},'resolveSiteLinkGroups');
const composition=compile(await read('lib/tenant/site-composition.ts'),{resolveSiteLinkGroups},'({ensureComposableSiteConfig,sanitizePages,normalizePageSlug})');
const {getRecommendedTemplate,TEMPLATE_DESIGNS}=compile(await read('lib/templates/designs.ts'),{},'({getRecommendedTemplate,TEMPLATE_DESIGNS})');
const buildDefaultSiteConfig=compile(await read('lib/tenant/default-site-config.ts'),{getRecommendedTemplate,...composition},'buildDefaultSiteConfig');
const authorship=compile(await read('lib/website-builder/draft-authorship.ts'),{buildDefaultSiteConfig},'({isUntouchedProvisionedWebsite,markWebsiteDraftAuthored,selectWebsiteGenerationTarget})');
const realValidateSiteConfig=compile(await read('lib/tenant/site-validation.ts'),{...composition,validateFooterContactFields,validateFooterPresentationFields},'validateSiteConfig');
const realDesign=compile(await read('lib/website-builder/design-choices.ts'),{TEMPLATE_DESIGNS},'({readWebsiteDesign,interviewWebsiteDesign,applyWebsiteDesign,ensurePremiumDesign,websiteCatalog})');
const diagnostics=[];
const commitWebsiteDraft=compile(await read('lib/apps/website-builder-draft-commit.ts'),{randomUUID,ensurePremiumDesign:realDesign.ensurePremiumDesign,logger:{error:(...args)=>diagnostics.push(args)}},'commitWebsiteDraft');
const sources={job:await read('apps/marketing/app/api/apps/website-builder/ai-generate/jobs/[jobId]/route.ts'),generate:await read('apps/marketing/app/api/apps/website-builder/ai-generate/route.ts'),import:await read('apps/marketing/app/api/apps/website-builder/sites/route.ts')};
const config={template:{id:'executive'},branding:{logoText:'Example'},seo:{title:'Example',description:'A customer studio.'},homepage:{},footer:{},meta:{parisInterviewCompleted:true},pages:[{id:'home',slug:'/',title:'Home',sections:[{id:'hero',type:'hero',content:{title:'Example',backdropImage:'/approved-studio.svg',image:'/owner.webp'},settings:{backdropPosition:'right',backdropOpacity:20}},{id:'intro',type:'rich_text',content:{title:'About',body:'A customer studio.'}},{id:'services',type:'services',content:{items:[{title:'Design',description:'Studio design.'}]}},{id:'faq',type:'faq',content:{items:[{question:'How do I start?',answer:'Contact the studio.'}]}},{id:'home-cta',type:'cta',content:{title:'Get started',buttonHref:'/contact'}}]},{id:'about',slug:'/about',title:'About',sections:[{id:'about-hero',type:'hero',content:{title:'About the studio'}},{id:'about-text',type:'rich_text',content:{title:'Our approach',body:'A considered approach.'}},{id:'about-cta',type:'cta',content:{title:'Contact',buttonHref:'/contact'}}]},{id:'contact',slug:'/contact',title:'Contact',sections:[{id:'contact-hero',type:'hero',content:{title:'Contact the studio'}},{id:'contact-text',type:'rich_text',content:{title:'Get in touch',body:'Tell us about your project.'}},{id:'form',type:'contact_form',content:{title:'Your message'}}]}]};
function fixture(mode,{user={id:'owner',email:'owner@example.test'},access={allowed:true,plan:'starter'},sites=[],readError=null,rpcError=null,generated=config,realNormalization=false,creditAllowed=true,reservationError=null,duringGeneration=null}={}){
 const calls=[],reservations=[],jobs=[];
 let modelCalls=0, creditChecks=0;
 const db={from(table){assert.equal(table,'user_websites');return {select(){return this},eq(){return this},order(){return Promise.resolve({data:sites,error:readError})}}},auth:{getUser:async()=>({data:{user}})}};
 const admin={...db,from(table){
  const readQuery=table==='user_websites'?db.from(table):{};
  return {...readQuery,insert(payload){
   assert.equal(creditChecks,1,'reservation must follow deferred credit admission');assert.equal(creditAllowed,true);
   assert.equal(payload.user_id,user.id,'write must be bound to authenticated owner');
   const job=table==='website_generation_jobs';assert.ok(job||table==='user_websites');
   (job?jobs:reservations).push(structuredClone(payload));
   return {select(columns){assert.equal(columns,job?'id':'id, updated_at');return this;},
    single:async()=>({data:!job&&reservationError?null:job?{id:'queued-job'}:{id:'reserved-site',updated_at:'reserved-token'},error:!job?reservationError:null})};
   }};
 },rpc:async(name,args)=>{calls.push({name,args});return {error:rpcError,data:rpcError?null:{website:{id:'saved'},creditsCharged:60,creditsRemaining:100}}}};
 const deps={resolveBrandKit,runAssetEngine,createAssetEngineDeps,generationResponse,createClient:async()=>db,getVerifiedUser:async client=>{const{data,error}=await client.auth.getUser();const user=data?.user??null;return user?{status:'authenticated',user,error:null,refreshed:false}:{status:'anonymous',user:null,error:error??null,refreshed:false};},requireAdminClient:async()=>admin,commitWebsiteDraft,...authorship,
  getWebsiteBuilderAccess:async()=>access,buildDefaultSiteConfig:()=>config,ensureComposableSiteConfig:realNormalization?composition.ensureComposableSiteConfig:x=>x,sanitizePages:realNormalization?composition.sanitizePages:x=>x,
  buildLicensedAssetProjectPolicy:()=>({}),NextResponse:{json:(body,options={})=>({body,status:options.status||200})},
  applyRateLimit:async()=>null,hydrateProcessEnv:async()=>{},runAITask:async()=>{modelCalls+=1;return {content:JSON.stringify(generated)}},generateSiteChunked:async()=>{modelCalls+=1;if(duringGeneration)await duringGeneration();return {generated}},
  validateHeroBackdropFields,validateFooterContactFields,validateFooterPresentationFields,suppliedFooterSocialLinks,suppliedFooterLogo,suppliedWebsiteContact,validateSiteConfig:realNormalization?realValidateSiteConfig:()=>({valid:true}),consumeWebsiteBuilderCredits:async(_db,_user,operation,options)=>{creditChecks+=1;assert.equal(operation,'initial_site_generation');assert.equal(options.deferDebitUntilCommit,true);return {allowed:creditAllowed,charged:0,isTrial:true}},
  missingRequiredWebsiteAnswers:()=>[],readWebsiteDesign:realNormalization?realDesign.readWebsiteDesign:x=>x,interviewWebsiteDesign:realNormalization?realDesign.interviewWebsiteDesign:x=>x,applyWebsiteDesign:realNormalization?realDesign.applyWebsiteDesign:x=>x,websiteCatalog:realNormalization?realDesign.websiteCatalog:()=>[],withApiAudit:(_path,fn)=>fn,logger:{error(){},warn(){}}};
 return {calls,reservations,jobs,deps,get modelCalls(){return modelCalls},get creditChecks(){return creditChecks},post:compile(sources[mode],deps,'POST')};
}
const request=(body={},signal=new AbortController().signal)=>({headers:new Headers(),signal,json:async()=>({businessName:'Example',brief:'A sufficiently detailed business description for generation.',brandKit:fixtureBrandKit,...body})});
test('missing brand kit fails before model work, credit evaluation or draft writes',async()=>{
 const f=fixture('generate');const response=await f.post(request({brandKit:null}));
 assert.equal(response.status,422);assert.equal(response.body.error,'BRAND_KIT_REQUIRED');
 assert.equal(f.creditChecks,0);assert.equal(f.modelCalls,0);assert.equal(f.calls.length,0);assert.equal(f.reservations.length,0);assert.equal(f.jobs.length,0);
});
test('insufficient draft credits stop model work and website writes', async () => {
 const fixtureWithEmptyWallet = fixture('generate', { creditAllowed: false });
 const response = await fixtureWithEmptyWallet.post(request());
 assert.equal(response.status, 402);
 assert.equal(fixtureWithEmptyWallet.modelCalls, 0);
 assert.equal(fixtureWithEmptyWallet.calls.length, 0);
 assert.equal(fixtureWithEmptyWallet.reservations.length, 0);
 assert.equal(fixtureWithEmptyWallet.jobs.length,0);
});
test('async generation denies insufficient credit before creating site or job rows',async()=>{
 const f=fixture('generate',{creditAllowed:false});
 assert.equal((await f.post(request({async:true}))).status,402);
 assert.equal(f.reservations.length,0);assert.equal(f.jobs.length,0);assert.equal(f.calls.length,0);
});
test('successful generation reserves the owned picture destination and commits using its exact revision',async()=>{
 const f=fixture('generate');const result=await f.post(request());
 assert.equal(result.status,201);assert.equal(f.reservations.length,1);assert.equal(f.jobs.length,0);
 assert.equal(f.reservations[0].user_id,'owner');
 assert.equal(f.calls[0].args.p_website_id,'reserved-site');assert.equal(f.calls[0].args.p_expected_updated_at,'reserved-token');
 assert.equal(f.calls[0].args.p_actor_id,'owner');assert.equal(f.calls[0].args.p_charge_trial,true);
});
test('reservation failure does not commit or charge a draft with an unknown storage destination',async()=>{
 const f=fixture('generate',{reservationError:{message:' unavailable '}});
 const response=await f.post(request());assert.equal(response.status,503);assert.equal(f.reservations.length,1);
 assert.equal(f.calls.length,0);assert.equal(f.jobs.length,0);
});
test('cancelled model result does not reserve a new website, queue a job or debit credits',async()=>{
 const controller=new AbortController();const f=fixture('generate',{duringGeneration:()=>controller.abort()});
 await assert.rejects(f.post(request({},controller.signal)));
 assert.equal(f.reservations.length,0);assert.equal(f.jobs.length,0);assert.equal(f.calls.length,0);
});
test('async generation records reserved site and original CAS token before checkpoint work',async()=>{
 const f=fixture('generate');const response=await f.post(request({async:true}));assert.equal(response.status,202);
 assert.equal(f.reservations.length,1);assert.equal(f.jobs.length,1);assert.equal(f.calls.length,0);assert.equal(f.modelCalls,0);
 assert.equal(f.jobs[0].context.reusableWebsiteId,'reserved-site');assert.equal(f.jobs[0].context.reusableWebsiteUpdatedAt,'reserved-token');
});
test('queued generation reuses the exact unchanged default, never an authored/published/missing/concurrently updated target',()=>{
 const draft={id:'reserved-site',updated_at:'reserved-token',site_name:'Example',site_config:buildDefaultSiteConfig({organizationName:'Example',contactEmail:'owner@example.test'}),is_published:false};
 const context={reusableWebsiteId:draft.id,reusableWebsiteUpdatedAt:draft.updated_at};
 const select=authorship.selectWebsiteGenerationTarget;
 assert.deepEqual(select([draft],context),{ok:true,website:draft});
 assert.deepEqual(select([{...draft,updated_at:'new-token'}],context),{ok:false});
 const changed={...draft,site_config:authorship.markWebsiteDraftAuthored(draft.site_config)};
 assert.deepEqual(select([changed],context),{ok:false});
 assert.deepEqual(select([{...draft,is_published:true}],context),{ok:false});
 assert.deepEqual(select([{...draft,id:'another-site'}],context),{ok:false});
 // Jobs created before revision pinning remain safely resumable only
 // against an untouched owned placeholder, never an authored record.
 assert.deepEqual(select([changed],{reusableWebsiteId:draft.id}),{ok:false});
 assert.deepEqual(select([draft],{reusableWebsiteId:draft.id}),{ok:true,website:draft});
 const legacy={...draft,updated_at:null};
 assert.deepEqual(select([legacy],{reusableWebsiteId:draft.id,reusableWebsiteUpdatedAt:null}),{ok:true,website:legacy});
 assert.deepEqual(select([draft],{reusableWebsiteId:draft.id,reusableWebsiteUpdatedAt:null}),{ok:false});
 assert.deepEqual(select([draft],{reusableWebsiteId:draft.id,reusableWebsiteUpdatedAt:42}),{ok:false});
});
test('real durable job route enforces admitted revision on resume and commits only the untouched owner draft',async()=>{
 const original={id:'reserved-site',updated_at:'reserved-token',site_name:'Example',site_config:buildDefaultSiteConfig({organizationName:'Example',contactEmail:'owner@example.test'}),is_published:false};
 async function advance(site,context) {
  const f=fixture('generate',{sites:site?[site]:[]});
  const job={id:'queued-job',user_id:'owner',status:'queued',phase:'paused-before:next',request_body:await request().json(),context,chunks:{shell:'already checkpointed'},result:null,error:null,heartbeat_at:'2026-01-01'};
  const admin=await f.deps.requireAdminClient(); const updates=[];
  let modelCalls=0;
  function jobQuery(){
   let update=null; const filters={}; let checked=false;
   const check=()=>{assert.deepEqual(filters,{id:job.id,user_id:job.user_id});if(update&&!checked){updates.push(structuredClone(update));Object.assign(job,update);checked=true;}};
   const q={select(){return q;},update(payload){update=payload;return q;},eq(key,value){filters[key]=value;return q;},
    async maybeSingle(){check();return {data:structuredClone(job),error:null};},async single(){check();return {data:structuredClone(job),error:null};},
    then(resolve){check();return Promise.resolve({data:structuredClone(job),error:null}).then(resolve);}};
   return q;
  }
  const route=compile(sources.job,{...f.deps,requireAdminClient:async()=>({...admin,from(table){return table==='website_generation_jobs'?jobQuery():admin.from(table);}}),
   ChunkedGenerationError:class extends Error{},generateSiteChunked:async args=>{modelCalls+=1;assert.equal(args.completedChunks.get('shell'),'already checkpointed');return {generated:config};}},'POST');
  const response=await route(request(),{params:Promise.resolve({jobId:job.id})});return {response,updates,calls:f.calls,modelCalls};
 }
 const context={reusableWebsiteId:original.id,reusableWebsiteUpdatedAt:original.updated_at};
 for(const row of [{...original,updated_at:'changed'}, {...original,site_config:authorship.markWebsiteDraftAuthored(original.site_config)},null]){
  const r=await advance(row,context);assert.equal(r.response.status,409);assert.equal(r.modelCalls,0);assert.equal(r.calls.length,0);assert.equal(r.updates.at(-1).status,'failed');
 }
 const success=await advance(original,context);
 assert.equal(success.response.status,200);assert.equal(success.modelCalls,1);assert.equal(success.calls.length,1);
 assert.equal(success.calls[0].args.p_website_id,original.id);assert.equal(success.calls[0].args.p_expected_updated_at,original.updated_at);assert.equal(success.updates.at(-1).status,'completed');
});
for(const mode of ['generate','import']){
 test(`${mode} denies signed-out and denied subscription before writes`,async()=>{
  for(const options of [{user:null},{access:{allowed:false}}]){const f=fixture(mode,options);const r=await f.post(request());assert.ok([401,403].includes(r.status));assert.equal(f.calls.length,0)}
 });
 test(`${mode} fails closed on owned-site read error`,async()=>{const f=fixture(mode,{readError:{message:'unavailable'}});assert.equal((await f.post(request())).status,503);assert.equal(f.calls.length,0)});
 test(`${mode} carries original placeholder token and server-owned billing`,async()=>{
  const f=fixture(mode,{sites:[{id:'existing',updated_at:'precise-token',site_config:buildDefaultSiteConfig({organizationName:'Example',contactEmail:'owner@example.test'})}]});
  assert.equal((await f.post(request())).status,200);assert.equal(f.calls.length,1);
  const args=f.calls[0].args;assert.equal(args.p_expected_updated_at,'precise-token');assert.equal(args.p_website_id,'existing');assert.equal(args.p_actor_id,'owner');assert.equal(args.p_charge_trial,mode==='generate');
 });
 test(`${mode} reports stale commit without claiming a charge`,async()=>{const f=fixture(mode,{rpcError:{code:'P0409'}});const r=await f.post(request());assert.equal(r.status,409);if(mode==='generate')assert.equal(r.body.creditsCharged,0)});
 test(`${mode} preserves enterprise unlimited plan`,async()=>{const f=fixture(mode,{access:{allowed:true,plan:'enterprise'},sites:Array.from({length:5},(_,id)=>({id,site_config:config}))});assert.equal((await f.post(request())).status,201);assert.equal(f.calls[0].args.p_plan,'enterprise')});
}
test('import rejects another owner target',async()=>{const f=fixture('import');assert.equal((await f.post(request({existingSiteId:randomUUID()}))).status,404);assert.equal(f.calls.length,0)});
test('lost commit response retries exact receipt arguments once',async()=>{const calls=[];const admin={rpc:async(n,a)=>{calls.push(a);return calls.length===1?{data:null,error:{message:'lost response'}}:{data:{website:{id:'saved'}},error:null}}};const result=await commitWebsiteDraft(admin,{});assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(result.data.website.id,'saved')});

test('import preserves shared grouped navigation through normalization',async()=>{const f=fixture('import');const groups=[{label:'Explore',pageIds:['home']}];await f.post(request({siteConfig:{...config,navigationGroups:groups}}));assert.deepEqual(f.calls[0].args.p_site_config.navigationGroups,groups)});

test('failed commit logs one bounded diagnostic without customer payload',async()=>{
 for(const code of ['42501','PGRST202','P0503',undefined]) {
  diagnostics.length=0;let calls=0;
  const result=await commitWebsiteDraft({rpc:async()=>{calls++;return {data:null,error:{code,message:'SECRET SITE CONTENT',details:'PRIVATE BACKUP'}}}}, {p_operation:'import',p_site_config:{secret:'DO NOT LOG'}});
  assert.equal(calls,code?1:2);assert.equal(diagnostics.length,1);
  assert.deepEqual(diagnostics[0][1],{requestId:result.requestId,operation:'import',code:code||'UNKNOWN'});
  assert.doesNotMatch(JSON.stringify(diagnostics),/SECRET|PRIVATE|DO NOT LOG/);
 }
});
test('a recovered transport response does not log a failed commit',async()=>{
 diagnostics.length=0;let calls=0;
 await commitWebsiteDraft({rpc:async()=>++calls===1?{data:null,error:{message:'transport'}}:{data:{website:{id:'saved'}},error:null}},{});
 assert.equal(diagnostics.length,0);
});

test('generation preserves approved decorative layer independently of foreground image',async()=>{const f=fixture('generate');await f.post(request());const hero=f.calls[0].args.p_site_config.pages[0].sections[0];assert.equal(hero.content.backdropImage,'/approved-studio.svg');assert.equal(hero.content.image,'/owner.webp');assert.equal(hero.settings.backdropPosition,'right');assert.equal(hero.settings.backdropOpacity,20)});

for(const mode of ['generate','import']) test(mode+' rejects raw malformed backdrop fields before normalization or commit',async()=>{
 for(const patch of [{settings:{backdropPosition:['right']}},{settings:{backdropOpacity:{value:12}}},{settings:{backdropOpacity:null}},{content:{backdropImage:{url:'/graphic.svg'}}}]) {
  const bad=structuredClone(config);Object.assign(bad.pages[0].sections[0],patch);
  const f=fixture(mode,{generated:bad,realNormalization:true});const response=await f.post(request({siteConfig:bad}));
  assert.equal(response.status,422);assert.equal(f.calls.length,0);assert.ok(response.body.validation.errors[0].code.startsWith('invalid_hero_backdrop'));
 }
});

for(const mode of ['generate','import']) test(mode+' persists valid backdrop with real normalization and validation',async()=>{
 const f=fixture(mode,{realNormalization:true});const r=await f.post(request({siteConfig:config}));
 assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(f.calls[0].args.p_site_config.pages[0].sections[0].settings.backdropPosition,'right');
 const hero=f.calls[0].args.p_site_config.pages[0].sections[0];
 assert.equal(hero.content.backdropImage,'/approved-studio.svg');assert.equal(hero.content.image,'/owner.webp');assert.equal(hero.settings.backdropOpacity,20);
 assert.equal(realValidateSiteConfig(f.calls[0].args.p_site_config).valid,true);
});


for(const mode of ['generate','import']) test(mode+' validates and persists the optional footer contact setting',async()=>{
 for(const invalid of [null,'true',1,[],{}]) {
  const bad={...config,footer:{showContactDetails:invalid}};
  const f=fixture(mode,{generated:bad,realNormalization:true});
  const response=await f.post(request({siteConfig:bad}));
  assert.equal(response.status,422);assert.equal(f.calls.length,0);
  assert.equal(response.body.validation.errors[0].code,'invalid_footer_contact');
 }
 const good={...config,footer:{showContactDetails:true}};
 const f=fixture(mode,{generated:good,realNormalization:true});
 assert.equal((await f.post(request({siteConfig:good}))).status,201);
 assert.equal(f.calls[0].args.p_site_config.footer.showContactDetails,true);
});


for(const briefMode of [true,false]) test('generation persists only supplied contact values through real transformations: brief='+briefMode, async()=>{
 const contact={email:'public@example.test',phone:'+1 (555) 123-4567',address:'123 Example Road',hours:['Monday 9–5']};
 const generated={...config,footer:{showContactDetails:true},contact};
 const f=fixture('generate',{generated,realNormalization:true});
 const supplied=Object.values(contact).flat().join(' | ');
 const body=briefMode?{brief:'Owner requests a contact footer. Publish these contact values: '+supplied}:{brief:undefined,answers:{businessName:'Example',contacts:supplied}};
 const response=await f.post(request(body));assert.equal(response.status,201,JSON.stringify(response.body));
 assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 assert.equal(f.calls[0].args.p_site_config.footer.showContactDetails,true);
});
test('generation omits fabricated, malformed, account-only and oversized contact data',async()=>{
 for(const contact of [null,[],{email:'owner@example.test',phone:123,address:{text:'123 Road'},hours:['Unprovided hours']},{email:'x'.repeat(181),hours:'Monday'}]) {
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request())).status,201);assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
});


test('generation rejects partial email and phone tokens while preserving exact owner contacts',async()=>{
 const source='Email: xsales@example.com; Phone: +1 (555) 123-4567';
 for(const contact of [{email:'sales@example.com'}, {email:'xsales@example.co'}, {phone:'555'}, {phone:'123-4567'}, {phone:'1 (555) 123-4567'}]) {
  const f=fixture('generate',{generated:{...config,contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Publish contact values exactly as supplied. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
 const contact={email:'xsales@example.com',phone:'+1 (555) 123-4567'};
 const f=fixture('generate',{generated:{...config,contact},realNormalization:true});
 assert.equal((await f.post(request({brief:'Publish contact values exactly as supplied. '+source}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
});
test('generation preserves hours from the actual Scheduling interview field',async()=>{
 const questions=compile(await read('lib/website-builder/interview.ts'),{},'WEBSITE_INTERVIEW_QUESTIONS');
 assert.ok(questions.some(question=>question.key==='scheduling'&&question.label==='Scheduling'));
 const contact={email:'public@example.test',phone:'+1 (555) 123-4567',address:'123 Example Road',hours:['Monday 9–5']};
 const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
 const response=await f.post(request({brief:undefined,answers:{businessName:'Example',contacts:'public@example.test; +1 (555) 123-4567',locations:'123 Example Road',scheduling:'Monday 9–5'}}));
 assert.equal(response.status,201,JSON.stringify(response.body));assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
});

test('generation never strips unsupported email prefixes or contact-adjacent letters', async()=>{
 const f=fixture('generate',{generated:{...config,contact:{email:'sales@example.com',phone:'5551234567'}},realNormalization:true});
 assert.equal((await f.post(request({brief:'Use these details exactly: %sales@example.com and ABC5551234567XYZ, no invented contacts.'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
});

test('generation retains complete phones before sentence-ending periods and numeric addresses',async()=>{
 for(const phone of ['317-555-0123','317.555.0123']) {
  const f=fixture('generate',{generated:{...config,contact:{phone,address:'123 Main Street'}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Owner asks to publish: Call '+phone+'. 123 Main Street. Contact column requested.'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{phone,address:'123 Main Street'});
 }
});

test('generation retains email addresses surrounded by prose punctuation',async()=>{
 for(const supplied of ['sales@example.com!','sales@example.com?','sales@example.com\u0027',"'sales@example.com'",'“sales@example.com”.','‘sales@example.com’!']) {
  const contact={email:'sales@example.com'};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website with these owner-supplied details. Email us at '+supplied}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 for(const supplied of ['%sales@example.com',"o'sales@example.com","'sales@example.com",'sales@example.com!evil','sales@example.com?subject=private']) {
  const f=fixture('generate',{generated:{...config,contact:{email:'sales@example.com'}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website using only these owner-supplied details: '+supplied}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
});

test('generation retains complete phones beside parenthesized availability',async()=>{
 for(const phone of ['317-555-0123','317.555.0123','+1 (317) 555-0123','+44 (20) 7946 0958']) {
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website with these owner-supplied details. Call '+phone+' (9-5).'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 const f=fixture('generate',{generated:{...config,contact:{phone:'9-5'}},realNormalization:true});
 assert.equal((await f.post(request({brief:'Build the requested business website. Call 317-555-0123 (9-5).'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
});

test('generation folds phone whitespace without accepting fragments',async()=>{
 for(const whitespace of ['\n','\t']) {
  for(const phone of ['+1 (317) 555-0123','555-0123','(317) 555-0123']) {
   const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact:{phone}},realNormalization:true});
   assert.equal((await f.post(request({brief:'Build the requested business website with these owner-supplied details. Call +1 (317)'+whitespace+'555-0123 for details.'}))).status,201);
   assert.deepEqual(f.calls[0].args.p_site_config.contact,phone.startsWith('+1')?{phone}:{});
  }
 }
});

test('generation preserves fully parenthesized phones and rejects partial variants',async()=>{
 for(const phone of ['(317-555-0123)','(317 555 0123)']) {
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website with this exact owner-supplied phone: '+phone+'.'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 for(const phone of ['317-555-0123','(317-555-0123','317-555-0123)','9-5']) {
  const f=fixture('generate',{generated:{...config,contact:{phone}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. Call (317-555-0123). Hours 9-5.'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
});

test('generation keeps spaced international prefixes and separate phone lines intact',async()=>{
 const international='+ 44 20 7946 0958';
 for(const phone of [international,'317-555-0123','800-555-0199']) {
  const source=phone===international?'Call '+international+' today.':'Phone lines:\n317-555-0123\n800-555-0199';
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website using the following exact owner contact details. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 const f=fixture('generate',{generated:{...config,contact:{phone:'44 20 7946 0958'}},realNormalization:true});
 assert.equal((await f.post(request({brief:'Build the requested business website. Call '+international+' today.'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
});

test('generation rejects incomplete phone continuations on either side of a line break',async()=>{
 for(const [source,phone] of [['+1 (317)\n555-0123','555-0123'],['+44 20 7946\n0958','+44 20 7946'],['+1 (317)\t555-0123','555-0123'],['+44 20 7946\n0958000','0958000'],['+44 20 7946\n0958000','+44 20 7946'],['Open 2026, call +44 20 7946\n0958000','0958000']]) {
  const f=fixture('generate',{generated:{...config,contact:{phone}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website from the owner contact details: '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
});


test('generation preserves prose-wrapped phones and rejects parenthesized suffix fragments',async()=>{
 for(const [source,phone,expected] of [
  ['Contact us (phone: 317-555-0123).','317-555-0123',{phone:'317-555-0123'}],
  ['Call (317)555-0123','555-0123',{}],
  ['Call 317-555-0123)','317-555-0123',{}],
 ]) {
  const f=fixture('generate',{generated:{...config,contact:{phone}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website using this owner contact text: '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,expected);
 }
});

test('generation keeps complete phones after prose separators and valid service short codes',async()=>{
 for(const [source,phone] of [
  ['Call us. 317-555-0123','317-555-0123'],
  ['Phone - 317-555-0123','317-555-0123'],
  ['Call 317-555-0123 9am–5pm weekdays.','317-555-0123'],
  ['For crisis support, call 988.','988'],
  ['Phone:\n988','988'],
  ['Phone:\r\n988','988'],
  ['Crisis hotline:\n988','988'],
  ['For crisis support, call:\n988','988'],
  ['Phone:\n988 (available around the clock)','988'],
  ['Phone:\n988 (24/7)','988'],
  ['Phone:\n988 — available around the clock','988'],
  ['988 (crisis hotline)','988'],
  ['988 — crisis support hotline','988'],
 ]) {
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 for(const phone of ['9-5','55','1234']) {
  const f=fixture('generate',{generated:{...config,contact:{phone}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. Hours 9-5. Call 988 for help.'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
});



test('generation preserves explicit trailing service destinations from contacts answers',async()=>{
 for(const [source,phone] of [
  ['911 (emergency)','911'],
  ['988 (phone)','988'],
  ['988 (call or text)','988'],
  ['988 (crisis hotline, available 24/7)','988'],
  ['988 (crisis hotline, free and confidential)','988'],
  ['211 (helpline, open weekdays)','211'],
  ['211 (helpline, open Monday-Friday)','211'],
  ['211 (helpline, available Monday through Friday, 9am-5pm)','211'],
  ['988 (crisis hotline, open 8:30am–5:00pm)','988'],
 ]) {
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  const response=await f.post(request({brief:undefined,answers:{businessName:'Example',contacts:source}}));
  assert.equal(response.status,201,JSON.stringify(response.body));
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
});


test('generation rejects split area codes and ordinary counts while preserving labeled adjacent phones',async()=>{
 for(const [source,phone] of [
  ['Phone:\n317\n555-0123','555-0123'],
  ['We served 123 customers and need a contact footer.','123'],
  ['We supported 988 learners and need a contact footer.','988'],
  ['We served 988 (learners) and need a contact footer.','988'],
  ['Annual reach:\n211 (learners receiving support)','211'],
  ['Annual totals:\n211 (text messages delivered)','211'],
  ['Annual totals:\n211 (learners receiving hotline support)','211'],
  ['Annual totals:\n211 (hotline, calls answered)','211'],
  ['Support services.\nWe served 988 learners.','988'],
  ['Support services:\nWe served 988 learners.','988'],
  ['Phone: 317-555-0123\nWe served 988 customers last year.','988'],
 ]) {
  const f=fixture('generate',{generated:{...config,contact:{phone}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
 for(const phone of ['317-555-0123','800-555-0199']) {
  const contact={phone};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  const source='Phone lines:\n317-555-0123\n800-555-0199 (toll free)';
  assert.equal((await f.post(request({brief:'Build the requested business website. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
});


test('generation requires destination context for inline service codes',async()=>{
 for(const source of ['We support 988 learners each year.','Our support reached 988 learners.']) {
  const f=fixture('generate',{generated:{...config,contact:{phone:'988'}},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
 }
 for(const source of ['Call 988 for help.','Support: 988','For help, use the support line 988.', 'Phone number: 988', 'Call us at 988 for help.']) {
  const contact={phone:'988'};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. '+source}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
});

test('generation retains a phone on the line after a postal address',async()=>{
 for(const address of ['Indianapolis, IN 46204','123 Main Street, Indianapolis, IN 46204-1234', 'Indianapolis IN 46204', 'Indianapolis, in 46204', 'Indianapolis, Indiana 46204', 'APO, AE 09012', 'FPO AP 96601', 'DPO, AA 34001-1234']) {
  const contact={phone:'317-555-0123'};
  const f=fixture('generate',{generated:{...config,footer:{showContactDetails:true},contact},realNormalization:true});
  assert.equal((await f.post(request({brief:'Build the requested business website. '+address+'\n317-555-0123'}))).status,201);
  assert.deepEqual(f.calls[0].args.p_site_config.contact,contact);
 }
 const f=fixture('generate',{generated:{...config,contact:{phone:'317-555-0123'}},realNormalization:true});
 assert.equal((await f.post(request({brief:'Build the requested business website. 46204\n317-555-0123'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
});


test('generation rejects the tail of an international phone split after five digits',async()=>{
 const f=fixture('generate',{generated:{...config,contact:{phone:'6789012'}},realNormalization:true});
 assert.equal((await f.post(request({brief:'Publish only the full phone. Phone: +49 12345\n6789012'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.contact,{});
});

for (const mode of ['generate','import']) test(mode+' rejects malformed raw footer presentation before commit', async()=>{
 for (const footer of [{showLogo:null},{showLogo:'true'},{layout:['columns']},{layout:'invalid'},{socialLinks:null},{socialLinks:{}},{socialLinks:[{label:'Profile',url:'https://example.test',icon:'unknown'}]},{socialLinks:[{label:'Profile',url:'javascript:alert(1)'}]},{socialLinks:[{label:'Profile',url:'https://user:pass@example.test'}]},{socialLinks:Array(7).fill({label:'Profile',url:'https://example.test'})}]) {
  const bad={...config,footer};const f=fixture(mode,{generated:bad,realNormalization:true});
  const response=await f.post(request({siteConfig:bad}));assert.equal(response.status,422,JSON.stringify(footer));assert.equal(f.calls.length,0);
  assert.equal(response.body.validation.errors[0].code,'invalid_footer_presentation');
 }
});
for (const mode of ['generate','import']) test(mode+' persists footer brand/layout/supplied profiles through real transformations',async()=>{
 const footer={showLogo:true,layout:'columns',socialLinks:[{label:'Our profile',url:'https://social.example.test/customer',icon:'linkedin'}],linkGroups:[{label:'Company',pageIds:['home']}]};
 const good={...config,branding:{...config.branding,logoImage:'/supplied-logo.svg'},footer};
 const f=fixture(mode,{generated:good,realNormalization:true});
 const response=await f.post(request({brief:'An independent studio. Approved logo: /supplied-logo.svg Approved social profile: https://social.example.test/customer',siteConfig:good}));
 assert.equal(response.status,201,JSON.stringify(response.body));const saved=f.calls[0].args.p_site_config;
 assert.deepEqual(saved.footer.socialLinks,footer.socialLinks);assert.equal(saved.footer.layout,'columns');assert.equal(saved.footer.showLogo,true);
 assert.deepEqual(saved.footer.linkGroups,footer.linkGroups);assert.equal(saved.branding.logoImage,'/supplied-logo.svg');
 assert.equal(realValidateSiteConfig(saved).valid,true);
});
test('generation omits invented and partial profile URLs',async()=>{
 const generated={...config,footer:{socialLinks:[{label:'Invented',url:'https://social.example.test/invented'},{label:'Partial',url:'https://social.example.test/customer'}]}};
 const f=fixture('generate',{generated,realNormalization:true});
 assert.equal((await f.post(request({brief:'An independent studio. Approved profile https://social.example.test/customer-other'}))).status,201);
 assert.deepEqual(f.calls[0].args.p_site_config.footer.socialLinks,[]);
});

test('generation does not enable an invented logo through the footer opt-in',async()=>{
 const generated={...config,branding:{...config.branding,logoImage:'https://images.example.test/invented.svg'},footer:{showLogo:true}};
 const f=fixture('generate',{generated,realNormalization:true});assert.equal((await f.post(request())).status,201);
 assert.equal(f.calls[0].args.p_site_config.branding.logoImage,undefined);
});

for (const mode of ['generate','import']) test(mode+' rejects ambiguous HTTPS profile destinations before committing',async()=>{
 for (const url of ['https:example.test','https:/example.test','https:///example.test']) {
  const bad={...config,footer:{socialLinks:[{label:'Profile',url}]}};
  const f=fixture(mode,{generated:bad,realNormalization:true});const response=await f.post(request({siteConfig:bad}));
  assert.equal(response.status,422,url);assert.equal(f.calls.length,0);
 }
});

test('generation retains colon-adjacent supplied profile/logo tokens and rejects longer-token prefixes',async()=>{
 const profile={label:'Studio community',url:'https://social.example.test/studio'};
 const generated={...config,branding:{...config.branding,logoImage:'/uploads/studio.svg'},footer:{showLogo:true,socialLinks:[profile]}};
 for(const suffix of ['', '-other']) {
  const f=fixture('generate',{generated,realNormalization:true});
  const response=await f.post(request({brief:'An independent studio. LinkedIn:'+profile.url+suffix+' Logo:/uploads/studio.svg'+suffix}));
  assert.equal(response.status,201);const saved=f.calls[0].args.p_site_config;
  assert.deepEqual(saved.footer.socialLinks,suffix?[]:[profile]);
  assert.equal(saved.branding.logoImage,suffix?undefined:'/uploads/studio.svg');
 }
});

test('generation preserves uppercase HTTPS supplied profile and logo sources through real transforms',async()=>{
 const profile={label:'Studio community',url:'HTTPS://social.example.test/studio'};
 const generated={...config,branding:{...config.branding,logoImage:'HTTPS://images.example.test/logo.svg'},footer:{showLogo:true,socialLinks:[profile]}};
 const f=fixture('generate',{generated,realNormalization:true});
 assert.equal((await f.post(request({brief:'An independent studio. LinkedIn:'+profile.url+' Logo:HTTPS://images.example.test/logo.svg'}))).status,201);
 const saved=f.calls[0].args.p_site_config;assert.deepEqual(saved.footer.socialLinks,[profile]);assert.equal(saved.branding.logoImage,generated.branding.logoImage);
});


test('generation commits the actual owner-supplied brand kit and asset-engine receipt',async()=>{
 const f=fixture('generate');const response=await f.post(request());assert.ok([200,201].includes(response.status));
 const committed=f.calls[0].args.p_site_config;
 assert.equal(committed.branding.primaryColor,fixtureBrandKit.primaryColor);
 assert.equal(committed.branding.accentColor,fixtureBrandKit.accentColor);
 assert.equal(committed.meta.assetEngine.brandKit.source,'owner-supplied');
 assert.equal(committed.meta.assetEngine.version,1);
 assert.ok(committed.meta.assetEngine.pageTemplates['/']);
});

test('generation rejects an incomplete premium composition without committing or charging', async()=>{
 const incomplete=structuredClone(config);incomplete.pages=incomplete.pages.slice(0,1);incomplete.pages[0].sections=incomplete.pages[0].sections.slice(0,1);
 const f=fixture('generate',{generated:incomplete,realNormalization:true});
 const response=await f.post(request());assert.equal(response.status,422);assert.equal(f.calls.length,0);assert.ok(response.body.validation.errors.some(error=>error.code==='premium_incomplete_site'));
});
