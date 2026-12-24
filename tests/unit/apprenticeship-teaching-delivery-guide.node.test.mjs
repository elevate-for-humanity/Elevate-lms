import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APPENDIX_A_STANDARDS } from '../../lib/compliance/appendix-a-standards.ts';
import { buildTeachingBlocks, suggestedTeachingWeeks, isApprenticeshipTeachingGuide, supplementalTeachingBlocks } from '../../lib/apprenticeship/teaching-delivery-guide.ts';

test('registered-source subject totals remain exact and guidance is unique',()=>{
 for(const [key, total] of [['barber',260],['esthetician',300],['manicurist',210]]) {
  const standard=APPENDIX_A_STANDARDS[key];
  const blocks=buildTeachingBlocks(standard);
  assert.equal(blocks.length,standard.relatedInstruction.length);
  assert.equal(blocks.reduce((a,b)=>a+b.hours,0),total);
  assert.deepEqual(blocks.map(b=>[b.subject,b.hours]),standard.relatedInstruction.map(r=>[r.title,r.hours]));
  for(const field of ['instructor','assignment','host','evidence']) {
   assert.equal(new Set(blocks.map(b=>b[field])).size,blocks.length);
   assert.ok(blocks.every(b=>b[field].length>35));
  }
  const weeks=suggestedTeachingWeeks(blocks);
  assert.equal(weeks.length,total/10);
  assert.ok(weeks.every(w=>w.hours===10));
  for (const b of blocks) assert.equal(weeks.flatMap(w=>w.subjects).filter(s=>s.subject===b.subject).reduce((n,p)=>n+p.hours,0),b.hours);
 }
});
test('no signed hours invented for unknown or malformed standard',()=>{
 assert.deepEqual(buildTeachingBlocks(null),[]);
 assert.deepEqual(buildTeachingBlocks({...APPENDIX_A_STANDARDS.barber,rapidsCode:'0096HY'}),[]);
 assert.deepEqual(buildTeachingBlocks({...APPENDIX_A_STANDARDS.barber,relatedInstructionHours:320}),[]);
 assert.deepEqual(suggestedTeachingWeeks([]),[]);
 assert.throws(()=>suggestedTeachingWeeks([{subject:'bad',hours:-1}]));
 assert.throws(()=>suggestedTeachingWeeks([],0));
});
test('supported pathways display guide without declaring occupation approval',()=>{
 for(const slug of ['barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship','youth-culinary-apprenticeship','building-services-technician','industrial-maintenance','diesel-mechanic-curriculum-development','emt-apprenticeship','electrical','plumbing']) assert.equal(isApprenticeshipTeachingGuide(slug),true);
 assert.equal(isApprenticeshipTeachingGuide('random-program'),false);
});
test('guide attached only after existing assigned-course protections, no mutations or changed gating',()=>{
 const instructor=readFileSync(new URL('../../apps/admin/app/instructor/courses/[courseId]/page.tsx',import.meta.url),'utf8');
 const host=readFileSync(new URL('../../apps/lms/app/host-shop/dashboard/courses/[courseId]/page.tsx',import.meta.url),'utf8');
 const component=readFileSync(new URL('../../components/apprenticeship/ApprenticeshipTeachingGuide.tsx',import.meta.url),'utf8');
 assert.ok(instructor.indexOf('isAssignedCourseInstructor(db, user.id, courseId)')<instructor.indexOf('programSlug && apprenticeship'));
 assert.ok(host.indexOf('if(!course)notFound()')<host.indexOf('audience="host-shop"'));
 assert.match(component,/not an assigned schedule/);
 assert.match(component,/not new gradebook requirements/);
 assert.doesNotMatch(component,/\.insert\(|\.update\(|\.delete\(|fetch\(/);
});

test('other apprenticeship pathways have specific supplemental guidance but no invented hours',()=>{
 for (const slug of ['cosmetology-apprenticeship','culinary-apprenticeship','youth-culinary-apprenticeship','building-services-technician','emt-apprenticeship','electrical','plumbing','hvac-technician','automotive-technician','diesel-mechanic','industrial-maintenance','building-maintenance','janitorial-apprenticeship']) {
  const rows=supplementalTeachingBlocks(slug);
  assert.ok(rows.length>0,slug);
  assert.ok(rows.every(r=>!('hours' in r)&&r.instructor.length>40&&r.assignment.length>25&&r.host.length>25&&r.evidence.length>25));
 }
 assert.deepEqual(supplementalTeachingBlocks('unverified-path'),[]);
});

test('teaching guide consumes the canonical registered program boundary',()=>{
 const component=readFileSync(new URL('../../components/apprenticeship/ApprenticeshipTeachingGuide.tsx',import.meta.url),'utf8');
 assert.match(component,/from ['"]@\/lib\/apprenticeship\/registered-program-contract['"]/);
 assert.doesNotMatch(component,/from ['"]@\/lib\/compliance\/appendix-a-standards['"]/);
 assert.match(component,/getRegisteredProgramStandard\(programSlug\)\?\.standard \?\? null/);
});
