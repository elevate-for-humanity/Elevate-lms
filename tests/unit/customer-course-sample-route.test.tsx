import { expect,it,vi } from 'vitest';
const state=vi.hoisted(()=>({redirect:vi.fn((destination:string)=>{throw new Error(`redirect:${destination}`);})}));
vi.mock('next/navigation',()=>({redirect:state.redirect,notFound:()=>{throw Error('not found');}}));
vi.mock('@/components/store/CapabilitySubscriptionDemo',()=>({default:()=>null}));
import CapabilityDemoPage from '@/apps/marketing/app/store/demo/capability/[key]/page';
import { CAPABILITY_CATALOG } from '@/lib/platform/capability-catalog';
it('repairs the existing demo link so visitors reach the working editable sample',async()=>{
 await expect(CapabilityDemoPage({params:Promise.resolve({key:'course_builder'})})).rejects.toThrow('redirect:/store/course-builder/sample');
 const builder=CAPABILITY_CATALOG.find(capability=>capability.key==='course_builder');
 expect(builder).toMatchObject({appHref:'/apps/course-builder',demoHref:'/store/course-builder/sample'});
});
