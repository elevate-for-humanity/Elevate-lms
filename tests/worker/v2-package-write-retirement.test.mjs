import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectV2Package } from '../../scripts/course-builder/v2/inspect-package.mjs';

const keys=['ai-engineering','barber','bookkeeping','cdl','cna','cosmetology','culinary','drug-test-collection','emt','esthetician','hvac','nail','tax-preparation','welding','youth-culinary'];
const scriptRoot=fileURLToPath(new URL('../../scripts/',import.meta.url));
function fixture(dir,key) {
  const root=join(dir,'scripts/course-builder/v2',key);
  mkdirSync(join(root,'lessons'),{recursive:true});
  const course={newSlug:'sample-v2',title:'Sample',requiredHours:1,modules:[{slug:'module-one',subjectHours:1,lessonSlugs:['lesson-one','lesson-two']}]};
  const sections=course.modules[0].lessonSlugs.map((lessonSlug,i)=>({sectionNumber:i+1,pdfPage:i+1,lessonSlug,teaching:'Teaching fixture',prompts:{explain:'explain',practice:'practice',scenario:'scenario',checklist:['a','b','c','d']}}));
  const workbook={slug:'sample-workbook',sections};
  const write=(path,value)=>writeFileSync(join(root,path),JSON.stringify(value));
  write('course.json',course);write('workbook.json',workbook);
  for(const lesson of course.modules[0].lessonSlugs)write('lessons/'+lesson+'.json',{slug:lesson,moduleSlug:'module-one',title:lesson,durationMinutes:30,contentHtml:'<p>Test instruction</p>'});
  return {root,course,workbook,write};
}
test('all 15 former writers reject apply flags and retain read-only package inspection',()=>{
 const dir=mkdtempSync(join(tmpdir(),'course-inspect-'));
 try {
  for(const key of keys) {
   fixture(dir,key);
   const file=join(scriptRoot,'apply-'+key+'-v2.ts');
   // Exact authority-gate predicate; do not add these scripts to an allowlist.
   const source=readFileSync(file,'utf8');
   const writes=table=>new RegExp(`\\.from\\(['"]${table}['"]\\)[\\s\\S]{0,280}\\.(?:insert|upsert|update|delete)\\(`).test(source);
   assert.equal(['courses','course_modules','course_lessons'].some(writes),false,key);
   const no=spawnSync(process.execPath,[file,'--apply'],{cwd:dir,encoding:'utf8'});
   assert.notEqual(no.status,0,key);assert.match(no.stderr,/COURSE_FACTORY_REQUIRED/);
   const yes=spawnSync(process.execPath,[file,'--dry-run'],{cwd:dir,encoding:'utf8'});
   assert.equal(yes.status,0,yes.stderr);assert.equal(JSON.parse(yes.stdout).sections,2);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('inspector rejects missing references, wrong duration, duplicates, and reports nonmatching workbook order without rewriting IDs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'course-inspect-'));
 try {
  let f=fixture(dir,'one');
  const expected=inspectV2Package(f.root);assert.equal(expected.orderMismatch,0);
  [f.workbook.sections[0].lessonSlug,f.workbook.sections[1].lessonSlug]=[f.workbook.sections[1].lessonSlug,f.workbook.sections[0].lessonSlug];f.write('workbook.json',f.workbook);
  assert.equal(inspectV2Package(f.root).orderMismatch,2);
  f.workbook.sections[1].lessonSlug=f.workbook.sections[0].lessonSlug;f.write('workbook.json',f.workbook);
  assert.throws(()=>inspectV2Package(f.root),/Invalid workbook section/);
  f=fixture(dir,'two');f.course.modules[0].lessonSlugs[0]='absent';f.write('course.json',f.course);assert.throws(()=>inspectV2Package(f.root),/Missing/);
  f=fixture(dir,'three');f.course.modules[0].subjectHours=2;f.write('course.json',f.course);assert.throws(()=>inspectV2Package(f.root),/Module duration/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
