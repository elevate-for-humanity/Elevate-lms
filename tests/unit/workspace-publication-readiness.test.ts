import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({admin:vi.fn(),provision:vi.fn(),workspaceProvision:vi.fn(),snapshot:vi.fn(),emit:vi.fn(),workspace:null as any,site:null as any,license:null as any,writes:[] as any[],activeError:null as any,activeNoRow:false,authUser:null as any,authError:null as any,membership:null as any,membershipError:null as any,tenantMembership:null as any,tenantMembershipError:null as any,reads:[] as any[],filters:[] as any[]}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:mocks.authUser},error:mocks.authError})}})}));
vi.mock('@/lib/apps/website-builder-access',()=>({getWebsiteBuilderAccess:async()=>({allowed:true})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocks.admin}));
vi.mock('@/lib/tenant/provision-trial-website',()=>({provisionTrialWebsite:mocks.provision}));
vi.mock('@/lib/workspace/provision-workspace',()=>({provisionWorkspace:mocks.workspaceProvision}));
vi.mock('@/lib/tenant/published-website-snapshot',()=>({loadPublishedWebsiteSnapshot:mocks.snapshot}));
vi.mock('@/lib/platform/orchestration/events',()=>({emitPlatformEvent:mocks.emit,PlatformEventType:{PROVISIONING_COMPLETED:'completed'}}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn(),info:vi.fn()}}));
import { startWorkspaceTrial } from '@/lib/workspace/start-workspace-trial';
import { processWorkspaceProvision } from '@/lib/jobs/handlers/workspace-provision';
const input={organizationName:'Business',ownerEmail:'owner@example.com'};
const builderUrl='https://www.elevateforhumanity.org/apps/website-builder/edit/site';
const job={id:'job',tenant_id:'tenant',payload:{workspace_id:'workspace',organization_id:'organization',slug:'business',source_platform_event_id:'event'}} as any;
beforeEach(()=>{
 vi.clearAllMocks();mocks.writes=[];mocks.reads=[];mocks.filters=[];mocks.activeError=null;mocks.activeNoRow=false;
 mocks.authUser={id:'owner',email:input.ownerEmail,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false};mocks.authError=null;mocks.membership=null;mocks.membershipError=null;mocks.tenantMembership=null;mocks.tenantMembershipError=null;
 mocks.workspace={id:'workspace',slug:'business',tenant_id:'tenant',organization_id:'organization',status:'provisioning',metadata:{keep:'retained'},owner_email:input.ownerEmail,created_at:'2026-11-29T00:00:00Z',trial_ends_at:'2099-12-01T00:00:00Z'};
 mocks.site={id:'site',user_id:'owner',organization_id:'organization',is_published:true,subdomain:'business'};
 mocks.license={id:'license',tier:'trial',status:'active',expires_at:'2099-12-01T00:00:00Z'};
 mocks.provision.mockResolvedValue({ok:true,websiteId:'site',builderUrl,publicUrl:null});
 mocks.workspaceProvision.mockImplementation(async()=>{mocks.workspace={id:'workspace',metadata:{keep:'retained'}};return {ok:true,workspaceId:'workspace',tenantId:'tenant',organizationId:'organization'};});
 mocks.snapshot.mockResolvedValue({website_id:'site',subdomain:'business'});
 mocks.admin.mockResolvedValue({from:(table:string)=>{
  mocks.reads.push(table);
  let operation='select',values:any;
  const result=()=>{
   if(operation!=='select'){mocks.writes.push({table,operation,values});return {data:table==='customer_workspaces'&&values?.status==='active'&&!mocks.activeNoRow?{id:'workspace',...values}:null,error:table==='customer_workspaces'&&values?.status==='active'?mocks.activeError:null};}
   return {data:table==='organization_users'?mocks.membership:table==='tenant_memberships'?mocks.tenantMembership:table==='customer_workspaces'?mocks.workspace:table==='managed_licenses'?mocks.license:table==='user_websites'?mocks.site:table==='organizations'?{name:'Business'}:null,error:table==='organization_users'?mocks.membershipError:table==='tenant_memberships'?mocks.tenantMembershipError:null};
  };
  const q:any={select:()=>q,eq:(key:string,value:any)=>{mocks.filters.push({table,key,value});return q;},in:()=>q,order:()=>q,limit:()=>q,update:(value:any)=>{operation='update';values=value;return q;},insert:(value:any)=>{operation='insert';values=value;return q;},maybeSingle:async()=>result(),then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject)};return q;
 }});
});
describe('workspace readiness follows real website publication',()=>{
 it('persists active readiness when recovering a pending workspace after verified publication',async()=>{
  const result=await startWorkspaceTrial(input);
  expect(result).toMatchObject({ok:true,status:'active',recovered:true,workspaceUrl:builderUrl,builderUrl,publicPreviewUrl:null,dashboardUrl:builderUrl});
  expect(mocks.writes).toContainEqual(expect.objectContaining({table:'customer_workspaces',values:expect.objectContaining({status:'active',workspace_url:builderUrl})}));
 });
 it('does not report recovered success when publication fails',async()=>{
  mocks.provision.mockResolvedValue({ok:false,error:'Content review required'});
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:503});
  expect(mocks.writes.filter(row=>row.table==='customer_workspaces'&&row.values?.status==='active')).toHaveLength(0);
 });
 it('does not report recovered success when active readiness cannot be stored',async()=>{
  mocks.activeError={code:'database unavailable'};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:503});
 });
 it('preserves prior provisioning metadata while recording new active publication evidence',async()=>{
  mocks.workspace=null;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,status:'active'});
  expect(mocks.writes).toContainEqual(expect.objectContaining({table:'customer_workspaces',values:expect.objectContaining({status:'active',metadata:expect.objectContaining({keep:'retained',website_id:'site'})})}));
 });
 it('does not claim a newly provisioned workspace is active when its final readiness write fails',async()=>{
  mocks.workspace=null;mocks.activeError={code:'database unavailable'};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:503});
  expect(mocks.workspaceProvision).toHaveBeenCalledOnce();expect(mocks.provision).toHaveBeenCalledOnce();
 });
 it.each([true,false])('does not claim readiness when the expected workspace update matches no row (recovery=%s)',async recovery=>{
  if(!recovery)mocks.workspace=null;
  mocks.activeNoRow=true;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:503});
 });
 it.each(['suspended','canceled','past_due','expired'])('does not revive a %s trial license through recovery',async status=>{
  mocks.license.status=status;
  if(status==='expired')mocks.license.expires_at='2020-01-01T00:00:00Z';
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});expect(mocks.provision).not.toHaveBeenCalled();
 });
 it('worker cannot claim readiness without a confirmed private draft receipt',async()=>{
  mocks.workspace.status='active';mocks.snapshot.mockResolvedValue(null);mocks.provision.mockResolvedValue({ok:false,error:'Publication incomplete'});
  await expect(processWorkspaceProvision(job)).rejects.toThrow('Publication incomplete');
  expect(mocks.provision).toHaveBeenCalledOnce();expect(mocks.emit).not.toHaveBeenCalled();
 });
 it('worker emits no completion when readiness persistence fails after publication',async()=>{
  mocks.activeError={message:'database unavailable'};
  await expect(processWorkspaceProvision(job)).rejects.toEqual(mocks.activeError);expect(mocks.emit).not.toHaveBeenCalled();
 });
 it('worker emits no completion when the workspace update matches no row',async()=>{
  mocks.activeNoRow=true;
  await expect(processWorkspaceProvision(job)).rejects.toThrow('Workspace readiness could not be recorded');expect(mocks.emit).not.toHaveBeenCalled();
 });
 it('worker preserves a verified active private editor on idempotent retry',async()=>{
  mocks.workspace.status='active';mocks.workspace.workspace_url=builderUrl;mocks.workspace.metadata={website_id:'site',public_preview_url:null,editor_ready:true,owner_onboarding:'claimed'};
  await processWorkspaceProvision(job);expect(mocks.provision).toHaveBeenCalledOnce();expect(mocks.emit).toHaveBeenCalledOnce();
  expect(mocks.writes.filter(row=>row.table==='customer_workspaces'&&row.values?.status==='active')).toHaveLength(0);
 });
});

describe('existing trial recovery requires server-owned Auth proof',()=>{
 it.each([null,{id:'attacker',email:'attacker@example.com',email_confirmed_at:'2026-01-01'},
  {id:'anonymous',email:'owner@example.com',email_confirmed_at:'2026-01-01',is_anonymous:true},
  {id:'unconfirmed',email:'owner@example.com',email_confirmed_at:null}])('rejects a public, unrelated, anonymous or unconfirmed caller before every write (%j)',async user=>{
  mocks.authUser=user;mocks.site=null;
  const result=await startWorkspaceTrial({...input,actorId:'owner',user:{id:'owner',email:'owner@example.com'},user_metadata:{role:'org_owner',email_verified:true}} as any);
  expect(result).toMatchObject({ok:false,status:403});expect(mocks.writes).toHaveLength(0);
  expect(mocks.provision).not.toHaveBeenCalled();expect(mocks.workspaceProvision).not.toHaveBeenCalled();
  expect(mocks.reads).not.toContain('managed_licenses');expect(result).not.toHaveProperty('organizationId');
 });
 it('does not accept a session whose lookup failed even when an owner-shaped user is returned',async()=>{
  mocks.authError={message:'Session signature invalid'};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});expect(mocks.writes).toHaveLength(0);
 });
 it('binds proof to the stored owner email, not merely the submitted lookup field',async()=>{
  mocks.workspace.owner_email='different-owner@example.com';
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});expect(mocks.writes).toHaveLength(0);
 });
 it.each([{role:'org_owner',status:'inactive'},{role:'org_admin',status:'revoked'},{role:'report_viewer',status:'active'}])('honors an existing restricted owner/org membership (%j)',async membership=>{
  mocks.membership=membership;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});expect(mocks.writes).toHaveLength(0);expect(mocks.provision).not.toHaveBeenCalled();
 });
 it('fails closed when membership restrictions cannot be checked',async()=>{
  mocks.membershipError={message:'Read unavailable'};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});expect(mocks.writes).toHaveLength(0);
 });
 it.each([null,{role:'org_owner',status:'active'},{role:'org_admin',status:'active'}])('allows the confirmed owner to finish recovery with valid bootstrap/member authority (%j)',async membership=>{
  mocks.membership=membership;mocks.site={id:'site',user_id:null,is_published:false};mocks.snapshot.mockResolvedValue(null);
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,recovered:true});expect(mocks.provision).toHaveBeenCalledOnce();
  expect(mocks.filters).toContainEqual({table:'organization_users',key:'organization_id',value:'organization'});
  expect(mocks.filters).toContainEqual({table:'organization_users',key:'user_id',value:'owner'});
 });
 it.each(['student','learner','viewer','member'])('rejects an existing %s tenant role before claiming a draft or mutating a license',async role=>{
  mocks.tenantMembership={role};mocks.site={id:'site',user_id:null,is_published:false};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});
  expect(mocks.writes).toHaveLength(0);expect(mocks.provision).not.toHaveBeenCalled();
  expect(mocks.reads).not.toContain('managed_licenses');
  expect(mocks.filters).toContainEqual({table:'tenant_memberships',key:'tenant_id',value:'tenant'});
  expect(mocks.filters).toContainEqual({table:'tenant_memberships',key:'user_id',value:'owner'});
 });
 it('rejects unavailable tenant authority before every recovery side effect',async()=>{
  mocks.tenantMembershipError={message:'Unavailable'};
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:false,status:403});
  expect(mocks.writes).toHaveLength(0);expect(mocks.provision).not.toHaveBeenCalled();
 });
 it.each([null,{role:'owner'},{role:'admin'}])('allows only owner bootstrap or an existing tenant administrator (%j)',async tenantMembership=>{
  mocks.tenantMembership=tenantMembership;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,recovered:true});
  expect(mocks.provision).toHaveBeenCalledWith(expect.objectContaining({ownerUserId:'owner'}));
 });
 it('preserves brand-new public trial signup without requiring an existing session or membership',async()=>{
  mocks.workspace=null;mocks.authUser=null;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,status:'active'});
  expect(mocks.workspaceProvision).toHaveBeenCalledOnce();expect(mocks.reads).not.toContain('organization_users');
 });
});

describe('builder entitlement readiness is separate from public publication',()=>{
 it('returns a private editor and null public preview for a new trial without publishing',async()=>{
  mocks.workspace=null;
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,workspaceUrl:builderUrl,dashboardUrl:builderUrl,builderUrl,publicPreviewUrl:null,status:'active'});
  expect(mocks.provision).toHaveBeenCalledWith(expect.objectContaining({ownerUserId:'owner'}));
 });
 it('retains a real previously published URL independently from its private editor on owner recovery',async()=>{
  mocks.provision.mockResolvedValue({ok:true,websiteId:'site',builderUrl,publicUrl:'https://business.elevateforhumanity.org'});
  expect(await startWorkspaceTrial(input)).toMatchObject({ok:true,workspaceUrl:builderUrl,publicPreviewUrl:'https://business.elevateforhumanity.org'});
 });
 it('records the confirmed website ID and truthful private publication state in async completion',async()=>{
  await processWorkspaceProvision(job);
  expect(mocks.emit).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({payload:expect.objectContaining({website_id:'site',public_site_verified:false,verified_resource:true})}));
  expect(mocks.writes).toContainEqual(expect.objectContaining({table:'customer_workspaces',values:expect.objectContaining({workspace_url:builderUrl,metadata:expect.objectContaining({website_id:'site',builder_url:builderUrl,public_preview_url:null})})}));
 });
});
