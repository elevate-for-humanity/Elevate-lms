import {afterEach, beforeEach, it, expect, vi} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import TrainingPage from '@/apps/marketing/app/programs/[program]/training/page';

const fixture = vi.hoisted(() => ({tables:{} as Record<string,any[]>, error:''}));
vi.mock('@/lib/supabase/public',()=>({createPublicClient:vi.fn()}));
vi.mock('@/lib/auth/resolve-session',()=>({getVerifiedUser:async()=>({user:{id:'student'}})}));
vi.mock('@/components/ui/Breadcrumbs',()=>({Breadcrumbs:()=>null}));
vi.mock('@/lib/supabase/server',()=>({
  createClient:async()=>({from:(table:string)=>{
    let rows=fixture.tables[table] || [];
    const read=()=>({data:rows,error:table===fixture.error?{message:'read unavailable'}:null});
    const q:any={select:()=>q,eq:(key:string,val:any)=>{rows=rows.filter(row=>row[key]===val);return q;},
      order:()=>q,or:()=>q,not:()=>q,in:(key:string,ids:string[])=>{rows=rows.filter(row=>ids.includes(row[key]));return q;},
      maybeSingle:async()=>({data:rows[0],error:null}),then:(resolve:any)=>resolve(read())};
    return q;
  }}),
}));
const learner={user_id:'student',program_id:'program'};
const link={id:'link',program_id:'program',course_id:'internal',order_index:2,is_required:true};
const partner={id:'external',program_id:'program',is_active:true,is_required:true,partner_name:'Cisco Networking Academy',
  title:'Network Defense',external_url:'https://www.netacad.com',sort_order:1};
const renderPage=async()=>render(await TrainingPage({params:Promise.resolve({program:'cybersecurity-analyst'})}));
beforeEach(()=>{
  fixture.error='';
  fixture.tables={
    programs:[{id:'program',slug:'cybersecurity-analyst',title:'Cybersecurity Analyst'}],
    program_courses:[link],
    courses:[{id:'internal',title:'Security Basics',status:'published'}],
    program_enrollments:[{...learner,status:'active',course_id:'internal'}],
    program_external_courses:[partner,{...partner,id:'blocked',is_required:false,partner_name:'Google / Coursera'}],
    external_course_completions:[{...learner,external_course_id:'external',completed_at:'2026-12-10'}],
  };
});
afterEach(cleanup);

it('tracks verified progress across reloads, never counting enrollment or pending proof as completion',async()=>{
  const initial=await renderPage();
  expect(screen.getByText('0%')).toBeInTheDocument();
  expect(screen.getAllByRole('link',{name:'Go to Partner Training'})).toHaveLength(1);
  expect(screen.getByRole('link',{name:'Continue'}).getAttribute('href')).toMatch(/\/lms\/courses\/internal$/);
  initial.unmount();
  Object.assign(fixture.tables.external_course_completions[0], {approved_by:'reviewer',approved_at:'2026-12-11'});
  const reviewed=await renderPage();
  expect(screen.getByText('50%')).toBeInTheDocument();
  reviewed.unmount();
  Object.assign(fixture.tables.program_enrollments[0],{status:'completed',completed_at:'2026-12-12'});
  await renderPage();
  expect(screen.getByText('100%')).toBeInTheDocument();
});
it('retains valid external training but never links a legacy-only record to a canonical-only player',async()=>{
  fixture.tables.training_courses=fixture.tables.courses;
  fixture.tables.courses=[];
  await renderPage();
  expect(screen.queryByRole('link',{name:'Continue'})).toBeNull();
  expect(screen.getByRole('link',{name:'Go to Partner Training'})).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/);
});
it('does not present zero progress when a ledger read fails',async()=>{
  fixture.error='external_course_completions';
  await renderPage();
  expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/);
  expect(screen.queryByText('0%')).toBeNull();
});
