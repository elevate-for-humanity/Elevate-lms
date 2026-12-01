import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const state=vi.hoisted(()=>({calls:[] as unknown[][]}));
vi.mock('@/lib/auth/require-role',()=>({requireRole:async()=>({user:{id:'admin'},profile:{role:'admin'},effectiveRoles:['admin']})}));
vi.mock('@/components/lms/CoursePracticalReviewQueue',()=>({default:()=>null}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({from:(table:string)=>{
 const query={select:()=>query,order:()=>query,limit:()=>query,not:()=>query,
 eq:(...args:unknown[])=>{state.calls.push([table,'eq',...args]);return query;},
 in:(...args:unknown[])=>{state.calls.push([table,'in',...args]);return query;},
 then:(resolve:(v:unknown)=>unknown)=>Promise.resolve({data:[],error:null}).then(resolve)};return query;
}})}));
import InstructorSubmissionsPage from '@/apps/admin/app/instructor/submissions/page';
import {SUBMISSION_REVIEW_URL} from '@/lib/lms/submission-review';
beforeEach(()=>{state.calls=[];});
it('opens the same submitted and under-review population counted by the admin queue',async()=>{
 const status=new URL(SUBMISSION_REVIEW_URL,'https://admin.elevateforhumanity.org').searchParams.get('status')!;
 renderToStaticMarkup(await InstructorSubmissionsPage({searchParams:Promise.resolve({status})}));
 expect(state.calls).toContainEqual(['step_submissions','in','status',['submitted','under_review']]);
 expect(state.calls).not.toContainEqual(['step_submissions','eq','status','awaiting_review']);
});
it('preserves single-status review tabs',async()=>{
 renderToStaticMarkup(await InstructorSubmissionsPage({searchParams:Promise.resolve({status:'approved'})}));
 expect(state.calls).toContainEqual(['step_submissions','eq','status','approved']);
});
