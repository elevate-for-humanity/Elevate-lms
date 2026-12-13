import {beforeEach, expect, it, vi} from 'vitest';
import {certificatePath, creditedExternalCourses} from '@/lib/curriculum/external-evidence.mjs';

const h = vi.hoisted(() => ({
  row: {} as Record<string,unknown>, writes: vi.fn(), admin: vi.fn(), denied: false,
}));
vi.mock('@/lib/api/withRateLimit', () => ({applyRateLimit: async()=>null}));
vi.mock('@/lib/admin/guards', () => ({
  apiRequireAdmin: async()=>({id:'admin'}),
  apiAuthGuard: async()=>h.denied ? {error:new Response(null,{status:401})} : {id:'learner'},
}));
vi.mock('@/lib/supabase/admin', () => ({requireAdminClient:h.admin}));
vi.mock('@/lib/supabase/server', () => ({createClient:async()=>({from:()=>query({id:'program'})})}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
vi.mock('@/lib/api/safe-error',()=>({safeError:(_msg:string,status:number)=>new Response(null,{status}),safeDbError:()=>new Response(null,{status:500})}));
import {PATCH} from '@/apps/admin/app/api/admin/programs/[programId]/external-courses/[itemId]/route';
import {POST as complete} from '@/apps/marketing/app/api/programs/[program]/external-courses/[courseId]/complete/route';
function query(row:object) {
  const q:any = {eq:()=>q,select:()=>q,maybeSingle:async()=>({data:row,error:null}),update:(value:object)=>{h.writes(value);return q;}};
  return q;
}
beforeEach(()=>{
  vi.clearAllMocks();
  h.denied=false;
  h.row={id:'c',partner_name:'Cisco Networking Academy',external_url:'https://www.netacad.com',is_active:true,updated_at:'2026-12-01'};
  h.admin.mockResolvedValue({from:()=>query(h.row)});
});
const patch=(body:object)=>PATCH({json:async()=>body} as any,{params:Promise.resolve({programId:'program',itemId:'c'})});
const submit=()=>complete({} as any,{params:Promise.resolve({program:'data',courseId:'c'})});
it('checks both the stored offering and the proposed edit before allowing publication', async()=>{
  expect((await patch({external_url:'https://www.coursera.org/path'})).status).toBe(422);
  h.row.partner_name='Google / Coursera';
  expect((await patch({is_active:true})).status).toBe(422);
  expect(h.writes).not.toHaveBeenCalled();
  expect((await patch({is_active:false})).status).toBe(200);
  expect(h.writes).toHaveBeenCalledOnce();
});
it('still allows edits to permitted training',async()=>{
  expect((await patch({title:'Networking Basics'})).status).toBe(200);
  expect(h.writes).toHaveBeenCalledOnce();
});
it('rejects anonymous submissions before privileged reads and blocked courses before upload',async()=>{
  h.denied=true;
  expect((await submit()).status).toBe(401);
  expect(h.admin).not.toHaveBeenCalled();
  h.denied=false;
  h.row.partner_name='Coursera';
  expect((await submit()).status).toBe(404);
  expect(h.writes).not.toHaveBeenCalled();
});
it('credits only the correct learner and program and deduplicates both completion histories',()=>{
  const original={user_id:'u',program_id:'p',external_course_id:'one',completed_at:'2026-12-11'};
  const approved={...original,approved_at:'2026-12-12',approved_by:'reviewer'};
  expect([...creditedExternalCourses([original],[approved,{...approved,external_course_id:'two'},
    {...approved,external_course_id:'wrong',user_id:'other'},{...approved,external_course_id:'wrong',program_id:'other'},
    {...approved,external_course_id:'rejected',rejection_reason:'invalid'},{...original,external_course_id:'pending'}],'u','p')]).toEqual(['one','two']);
});
it('resolves private evidence only within the original learner and course folder',()=>{
  const path='external-course-certs/u/c/123.pdf';
  expect(certificatePath(path,'u','c')).toBe(path);
  expect(certificatePath('https://project.test/storage/v1/object/public/documents/'+path,'u','c')).toBe(path);
  for(const bad of ['external-course-certs/other/c/123.pdf',path+'/../2.pdf','external-course-certs/u/d/123.pdf','https://unknown.test/1.pdf'])
    expect(certificatePath(bad,'u','c')).toBeNull();
});
