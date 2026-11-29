import { expect,it,vi } from 'vitest';
vi.mock('@/lib/course-builder/customer-access',()=>({CustomerCourseAccessError:class extends Error{constructor(readonly status:number,message:string){super(message);}}}));
import { customerCourseCommand, saveCustomerCourse } from '@/lib/course-builder/customer-editor';
const id='11111111-1111-4111-8111-111111111111';
it('rejects tenant/owner/publication injection and invalid amounts before persistence',()=>{
 for(const extra of [{tenantId:id},{created_by:id},{status:'published'},{approved:true},{is_active:true}])expect(customerCourseCommand.safeParse({action:'create-course',id,title:'Mine',description:'',...extra}).success).toBe(false);
 expect(customerCourseCommand.safeParse({action:'publish',courseId:id,version:1}).success).toBe(false);
 expect(customerCourseCommand.safeParse({action:'save-module',courseId:id,version:1,id,title:'Module',orderIndex:-1}).success).toBe(false);
});
it('passes only server-derived ownership to the transaction and reports conflicts as conflicts',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:null,error:{code:'40001'}});
 await expect(saveCustomerCourse({db:{rpc},userId:'verified-user',organizationId:'verified-org',tenantId:'verified-tenant'} as any,{action:'save-course',courseId:id,version:1,title:'Mine',description:''})).rejects.toMatchObject({status:409});
 expect(rpc).toHaveBeenCalledWith('save_customer_course_draft',expect.objectContaining({p_actor_id:'verified-user',p_tenant_id:'verified-tenant',p_organization_id:'verified-org'}));
});
