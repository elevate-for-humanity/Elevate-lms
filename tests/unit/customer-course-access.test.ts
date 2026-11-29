import { beforeEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({tenant:'tenant-a' as string|null,role:'owner',currentRole:null as string|null,currentStatus:'active',feature:true,org:'org-a' as string|null,error:null as any}));
vi.mock('@/lib/platform/resolve-tenant-for-user',()=>({resolveTenantIdForUser:async()=>state.tenant}));
vi.mock('@/lib/platform/organization-features',()=>({getOrganizationFeatures:async()=>({billingOrganizationId:state.org}),organizationHasFeature:()=>state.feature}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>({select:()=>{const q:any={eq:()=>q,maybeSingle:async()=>({data:table==='tenant_memberships'?{role:state.role}:state.currentRole ? {tenant_role:state.currentRole,status:state.currentStatus} : null,error:state.error})};return q;}})})}));
import { customerCourseAccess } from '@/lib/course-builder/customer-access';
beforeEach(()=>{Object.assign(state,{tenant:'tenant-a',role:'owner',currentRole:null,currentStatus:'active',feature:true,org:'org-a',error:null});});
it('admits a paid workspace owner without any platform admin role',async()=>{expect(await customerCourseAccess('customer-a')).toMatchObject({tenantId:'tenant-a',organizationId:'org-a',userId:'customer-a'});});
it('honors current active workspace ownership',async()=>{state.role='member';state.currentRole='owner';expect((await customerCourseAccess('customer-a')).userId).toBe('customer-a');});
it('denies missing workspace, ordinary member, expired/unpurchased feature, absent billing mapping, and database errors',async()=>{
 state.tenant=null;await expect(customerCourseAccess('a')).rejects.toMatchObject({status:403});state.tenant='tenant-a';
 state.role='member';await expect(customerCourseAccess('a')).rejects.toMatchObject({status:403});state.role='owner';
 state.feature=false;await expect(customerCourseAccess('a')).rejects.toMatchObject({status:402});state.feature=true;
 state.org=null;await expect(customerCourseAccess('a')).rejects.toMatchObject({status:402});state.org='org-a';state.error={message:'unavailable'};await expect(customerCourseAccess('a')).rejects.toThrow('could not be verified');
});

it('does not resurrect a revoked current owner from a legacy owner row',async()=>{state.currentRole='owner';state.currentStatus='revoked';await expect(customerCourseAccess('a')).rejects.toMatchObject({status:403});});
