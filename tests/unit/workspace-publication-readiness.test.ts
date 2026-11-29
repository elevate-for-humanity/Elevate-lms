import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({admin:vi.fn(),provision:vi.fn(),workspaceProvision:vi.fn(),snapshot:vi.fn(),emit:vi.fn(),workspace:null as any,site:null as any,license:null as any,writes:[] as any[],activeError:null as any,activeNoRow:false}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocks.admin}));
vi.mock('@/lib/tenant/provision-trial-website',()=>({provisionTrialWebsite:mocks.provision}));
vi.mock('@/lib/workspace/provision-workspace',()=>({provisionWorkspace:mocks.workspaceProvision}));
vi.mock('@/lib/tenant/published-website-snapshot',()=>({loadPublishedWebsiteSnapshot:mocks.snapshot}));
vi.mock('@/lib/platform/orchestration/events',()=>({emitPlatformEvent:mocks.emit,PlatformEventType:{PROVISIONING_COMPLETED:'completed'}}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn(),info:vi.fn()}}));
import { startWorkspaceTrial } from '@/lib/workspace/start-workspace-trial';
import { processWorkspaceProvision } from '@/lib/jobs/handlers/workspace-provision';
const input={organizationName:'Business',ownerEmail:'owner@example.com'};
const job={id:'job',tenant_id:'tenant',payload:{workspace_id:'workspace',organization_id:'organization',slug:'business',source_platform_event_id:'event'}} as any;
beforeEach(()=>{
 vi.clearAllMocks();mocks.writes=[];mocks.activeError=null;mocks.activeNoRow=false;
 mocks.workspace={id:'workspace',slug:'business',tenant_id:'tenant',organization_id:'organization',status:'provisioning',metadata:{keep:'retained'},owner_email:input.ownerEmail,created_at:'2026-11-29T00:00:00Z',trial_ends_at:'2099-12-01T00:00:00Z'};
 mocks.site={id:'site',is_published:true,subdomain:'business'};
 mocks.license={id:'license',tier:'trial',status:'active',expires_at:'2099-12-01T00:00:00Z'};
 mocks.provision.mockResolvedValue({ok:true,websiteId:'site',publicUrl:'https://business.app.elevateforhumanity.org'});
 mocks.workspaceProvision.mockImplementation(async()=>{mocks.workspace={id:'workspace',metadata:{keep:'retained'}};return {ok:true,workspaceId:'workspace',tenantId:'tenant',organizationId:'organization'};});
 mocks.snapshot.mockResolvedValue({website_id:'site',subdomain:'business'});
 mocks.admin.mockResolvedValue({from:(table:string)=>{
  let operation='select',values:any;
  const result=()=>{
   if(operation!=='select'){mocks.writes.push({table,operation,values});return {data:table==='customer_workspaces'&&values?.status==='active'&&!mocks.activeNoRow?{id:'workspace',...values}:null,error:table==='customer_workspaces'&&values?.status==='active'?mocks.activeError:null};}
   return {data:table==='customer_workspaces'?mocks.workspace:table==='managed_licenses'?mocks.license:table==='user_websites'?mocks.site:table==='organizations'?{name:'Business'}:null,error:null};
  };
  const q:any={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,limit:()=>q,update:(value:any)=>{operation='update';values=value;return q;},insert:(value:any)=>{operation='insert';values=value;return q;},maybeSingle:async()=>result(),then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject)};return q;
 }});
});
describe('workspace readiness follows real website publication',()=>{
 it('persists active readiness when recovering a pending workspace after verified publication',async()=>{
  const result=await startWorkspaceTrial(input);
  expect(result).toMatchObject({ok:true,status:'active',recovered:true});
  expect(mocks.writes).toContainEqual(expect.objectContaining({table:'customer_workspaces',values:expect.objectContaining({status:'active',workspace_url:'https://business.app.elevateforhumanity.org'})}));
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
 it('worker cannot treat a published flag without a durable snapshot as ready',async()=>{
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
 it('worker preserves a verified active publication on idempotent retry',async()=>{
  mocks.workspace.status='active';
  await processWorkspaceProvision(job);expect(mocks.provision).not.toHaveBeenCalled();expect(mocks.emit).toHaveBeenCalledOnce();
 });
});
