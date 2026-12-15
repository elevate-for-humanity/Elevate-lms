// Explicit owner-run gate. Run against an exact-SHA loopback production build
// with the approved isolated QA catalogue and one disposable learner receipt.
// No production credentials, no fixture provisioning, no mocked responses.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { QA_DATABASE, TARGETS, validateFixture, verifyIdentity, verifyCatalogue } from './immersive-qa-fixture.mjs';

const receiptPath = process.env.QA_IMMERSIVE_RECEIPT_PATH;
if (!receiptPath) throw new Error('QA_IMMERSIVE_RECEIPT_PATH is required; no authenticated test executed');
const fixture = validateFixture(JSON.parse(await readFile(receiptPath, 'utf8')), process.env);
const { createClient } = await import('@supabase/supabase-js');
const { chromium, expect: playwrightExpect } = await import('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 20000 });
const db = createClient(QA_DATABASE, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession:false, autoRefreshToken:false } });
const one = async query => {
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error('Isolated QA read failed: ' + error.code);
  return data;
};
const health = await fetch(fixture.base + '/api/health', { redirect:'error' });
assert.equal(health.status,200,'LMS health must pass');
assert.equal((await health.json()).commit,fixture.commit,'Exact local release SHA required');
const auth = await db.auth.admin.getUserById(fixture.learner);
assert.ok(!auth.error,'QA fixture identity unavailable');
verifyIdentity(auth.data.user, auth.data.user, fixture);
for (const target of Object.values(TARGETS)) {
  const section = await one(db.from('digital_workbook_sections').select('id,lesson_id,workbook_id').eq('id',target.section));
  assert.ok(section,'Release owner must mirror the authored QA workbook sections');
  const [lesson, workbook] = await Promise.all([
    one(db.from('course_lessons').select('id,course_id,slug,is_published').eq('id',target.lesson)),
    one(db.from('digital_workbooks').select('id,slug,is_active').eq('id',section.workbook_id)),
  ]);
  verifyCatalogue(target,section,lesson,workbook);
}
const workbookRow = target => db.from('digital_workbook_responses').select('answers,reviewed,version').eq('user_id',fixture.learner).eq('section_id',target.section);
const accounting = TARGETS.accounting;
const scenarioRow = () => db.from('interaction_progress').select('answers,score,completed,attempts,updated_at').eq('learner_id',fixture.learner).eq('course_id',accounting.course).eq('lesson_id',accounting.lesson).eq('interaction_id',fixture.interaction);
assert.equal(await one(scenarioRow()),null,'Refusing to overwrite an existing grade');
for (const target of Object.values(TARGETS)) assert.equal(await one(workbookRow(target)),null,'Refusing to overwrite existing workbook work');

const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const context = await browser.newContext({ viewport:{width:1280,height:900},serviceWorkers:'block' });
const page = await context.newPage();
const planned = new Map();
const submitted = new Map();
const answers = [0,0,7600,0,0,1,1,0,0,1];
const interactionPath = '/api/learner/interactions';
const interactionURL = fixture.base + interactionPath + '?' + new URLSearchParams({courseId:accounting.course,lessonId:accounting.lesson});
let authenticated = false;
// Only the intended scoring request or one pristine formative workpaper
// save per target may leave this browser after login. All responses are real.
await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== fixture.base && url.origin !== QA_DATABASE) return route.abort();
  if (['GET','HEAD','OPTIONS'].includes(request.method())) return route.continue();
  if (!authenticated && request.method() === 'POST' && url.origin === fixture.base && url.pathname === '/api/auth/signin' && request.postDataJSON()?.email === fixture.email) return route.continue();
  if (url.origin !== fixture.base || request.method() !== 'POST') return route.abort();
  const body = request.postDataJSON();
  if (!submitted.has(url.pathname) && url.pathname === interactionPath &&
    body?.courseId === accounting.course && body.lessonId === accounting.lesson && body.interactionId === fixture.interaction &&
    body.interactionType === 'simulation' && JSON.stringify(body.responses) === JSON.stringify(answers) && planned.has(interactionPath)) {
    submitted.set(url.pathname,body); return route.continue();
  }
  const field = planned.get(url.pathname);
  if (field && url.pathname.startsWith('/api/workbooks/sections/') && !submitted.has(url.pathname) &&
    body?.expectedVersion === 0 && body.reviewed === false &&
    typeof body.answers?.[field] === 'string' && body.answers[field].length > 30 &&
    Object.keys(body.answers).sort().join(',') === 'nextGoal,notes,practice1,practice2,practice3' &&
    Object.entries(body.answers).every(([key,value]) => key === field || value === '')) {
    submitted.set(url.pathname,body); return route.continue();
  }
  return route.abort();
});
const chapterURL = target => fixture.base + '/workbooks/' + target.workbook + '#section-' + target.section;
async function chapter(target, current = page) {
  const response = await current.goto(chapterURL(target), {waitUntil:'domcontentloaded'});
  assert.equal(response?.status(),200,'Original workbook route unavailable');
  await expect(current).toHaveURL(chapterURL(target));
}
async function reopen(callback) {
  const fresh = await browser.newContext({storageState:{cookies:await context.cookies(),origins:[]},serviceWorkers:'block'});
  // Roaming back to a workbook must not create a second save or send telemetry.
  await fresh.route('**/*',route => {
    const request=route.request(), url=new URL(request.url());
    return [fixture.base,QA_DATABASE].includes(url.origin) && ['GET','HEAD','OPTIONS'].includes(request.method()) ? route.continue() : route.abort();
  });
  try { await callback(await fresh.newPage()); } finally { await fresh.close(); }
}
async function open3D(lab) {
  await lab.getByRole('button',{name:'Explore in 3D'}).focus();
  await page.keyboard.press('Enter');
  await expect(lab.locator('canvas')).toBeVisible();
  await expect.poll(()=>lab.locator('canvas').evaluate(c=>!!c.getContext('webgl2')&&!c.getContext('webgl2').isContextLost())).toBe(true);
}
async function raycast(lab,selector) {
  const canvas=lab.locator('canvas'); await canvas.scrollIntoViewIfNeeded();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const box=await lab.locator(selector).boundingBox(), scene=await canvas.boundingBox();
  assert.ok(box && scene,'3D model target missing');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  assert.ok(x>scene.x&&x<scene.x+scene.width&&y>scene.y&&y<scene.y+scene.height,'3D target outside canvas');
  await page.mouse.click(x,y);
}
async function saveWorkpaper(target,field,lab,button,marker) {
  const path='/api/workbooks/sections/'+target.section;
  planned.set(path,field);
  const responseP=page.waitForResponse(r=>r.url()===fixture.base+path&&r.request().method()==='POST');
  await lab.getByRole('button',{name:button}).click();
  const response=await responseP;
  assert.equal(response.status(),200,'Workbook server save failed');
  assert.deepEqual((await response.json()).version,1);
  const data=await one(workbookRow(target));
  assert.deepEqual(data,{answers:submitted.get(path).answers,reviewed:false,version:1});
  assert.ok(data.answers[field].includes(marker),'Original workpaper not stored');
  await reopen(async fresh=>{
    await chapter(target,fresh);
    const href='/workbooks/'+target.workbook+'?'+new URLSearchParams({section:target.section,answer:field});
    await fresh.locator('a[href="'+href+'"]').click();
    await expect(fresh.locator('[id="'+target.section+'-'+field+'"]')).toHaveValue(data.answers[field]);
  });
}
try {
  await page.goto(fixture.base+'/login',{waitUntil:'domcontentloaded'});
  await page.locator('input[type=email],input[name=email]').first().fill(fixture.email);
  await page.locator('input[type=password]').first().fill(process.env.E2E_LEARNER_PASSWORD);
  await page.locator('button[type=submit]').first().click();
  await expect(page).not.toHaveURL(/\/login(?:[/?]|$)/);
  const me=await page.request.get(fixture.base+'/api/auth/me');
  assert.equal(me.status(),200);
  verifyIdentity((await me.json()).user,auth.data.user,fixture);
  authenticated=true;
  // Confirm authorization before any allowed POST.
  const get=await page.request.get(interactionURL);
  assert.equal(get.status(),200,'Assigned scored lesson unavailable');
  const interaction=(await get.json()).interactions.find(i=>i.id===fixture.interaction);
  assert.ok(interaction && interaction.data?.simulator==='scenario-sim' && interaction.data.simId==='bookkeeping-month-end-lab' && interaction.attempts===0 && !interaction.completed,'Fresh authored scenario required');
  await chapter(accounting);
  const lab=page.getByRole('region',{name:'Workbook lesson lab'});
  await open3D(lab);
  await lab.getByRole('button',{name:'Focus selected station'}).click();
  await raycast(lab,'[data-immersive-choice="0"]');
  await expect(lab.getByRole('button',{name:'Debit Equipment $1,200; Credit Cash $1,200'})).toHaveAttribute('aria-pressed','true');
  await lab.getByRole('button',{name:'Close 3D workspace'}).click();
  const groups=lab.getByRole('group');
  for(const i of [1,3,4]) await groups.nth(i).getByRole('button').first().click();
  await groups.nth(2).getByRole('spinbutton').fill('7600');
  for(const [i,defect] of [true,true,false,false,true].entries()) await groups.nth(5).getByRole('button',{name:defect?'Defect — act on it':'Serviceable'}).nth(i).click();
  planned.set(interactionPath,true);
  const gradeP=page.waitForResponse(r=>r.url()===fixture.base+interactionPath&&r.request().method()==='POST');
  await lab.getByRole('button',{name:'Score my attempt'}).click();
  const grade=await gradeP;
  assert.equal(grade.status(),200);
  const result=(await grade.json()).attempt;
  assert.ok(result.score===100&&result.completed===true&&result.attempts===1,'Authentic server score not confirmed');
  const row=await one(scenarioRow());
  assert.deepEqual(row,{answers,score:100,completed:true,attempts:1,updated_at:result.updated_at});
  await reopen(async fresh=>{
    await chapter(accounting,fresh);
    await expect(fresh.getByText('You have passed this simulation at 100%',{exact:false})).toBeVisible();
  });

  await chapter(TARGETS.payroll);
  await page.getByRole('button',{name:'Open Practice 1 answer box'}).click();
  const payroll=page.getByRole('region',{name:'Payroll practice workpaper'});
  await open3D(payroll);
  await payroll.getByRole('button',{name:'Focus selected station'}).click();
  await raycast(payroll,'[data-immersive-evidence="net"]');
  await expect(payroll.getByLabel('Net pay ($)',{exact:true})).toBeFocused();
  await payroll.getByRole('button',{name:'Close 3D workspace'}).click();
  for(const [i,value] of [2880,3888,3600,720,2880,288,288,2880,2880,720,288,1008].entries()) await payroll.getByRole('spinbutton').nth(i).fill(String(value));
  await payroll.getByRole('button',{name:'Check payroll workpaper'}).click();
  await expect(payroll.getByText('The figures reconcile to the source register.')).toBeVisible();
  await saveWorkpaper(TARGETS.payroll,'practice1',payroll,'Add workpaper to Practice 1','Payroll workpaper — Independent practice');

  for(const [target,choice,values,variant] of [
    [TARGETS.retail,'Selling price, excluding tax',[40,36,38.52],'1'],
    [TARGETS.business,'Revise the plan or verified capacity and recalculate',[20,125],'0'],
  ]) {
    await chapter(target);
    const project=page.getByRole('region',{name:target===TARGETS.retail?/operate a pricing and checkout desk simulation$/i:/plan capacity, staffing and break-even simulation$/i});
    await project.getByLabel('Practice case').selectOption(variant);
    await open3D(project);
    await project.getByRole('button',{name:/Make a decision/}).click();
    await project.getByRole('button',{name:'Focus selected station'}).click();
    await raycast(project,'[data-immersive-choice="1"]');
    await expect(project.getByLabel(choice,{exact:true})).toBeChecked();
    await project.getByRole('button',{name:'Close 3D workspace'}).click();
    for(const [i,value] of values.entries()) await project.getByRole('spinbutton').nth(i).fill(String(value));
    await project.getByLabel('Explain your decision and show your working').fill('Fictional QA exercise: '+fixture.runId+'; calculate from the source case and reconcile the operating decision.');
    await project.getByRole('button',{name:'Check this case'}).click();
    await expect(project.getByText('This case meets the self-check.')).toBeVisible();
    await saveWorkpaper(target,'practice3',project,'Add this attempt to Practice 3','Formative practice only; instructor project review is separate.');
  }
} finally {
  await browser.close();
  // Exact rows only; never delete an unknown response or newer revision.
  if(submitted.has(interactionPath)) {
    const row=await one(scenarioRow());
    if(row && row.attempts===1 && JSON.stringify(row.answers)===JSON.stringify(answers)) {
      const removed=await db.from('interaction_progress').delete().eq('learner_id',fixture.learner).eq('course_id',accounting.course).eq('lesson_id',accounting.lesson).eq('interaction_id',fixture.interaction).eq('attempts',1).eq('updated_at',row.updated_at).eq('answers',JSON.stringify(answers));
      assert.ok(!removed.error,'Isolated scenario cleanup failed');
    }
    assert.equal(await one(scenarioRow()),null,'Unexpected scenario row retained for owner inspection');
  }
  for(const target of Object.values(TARGETS)) {
    const body=submitted.get('/api/workbooks/sections/'+target.section);
    if(!body) continue;
    const removed=await db.from('digital_workbook_responses').delete().eq('user_id',fixture.learner).eq('section_id',target.section).eq('version',1).eq('reviewed',false).eq('answers',JSON.stringify(body.answers));
    assert.ok(!removed.error,'Isolated workbook cleanup failed');
    assert.equal(await one(workbookRow(target)),null,'Unexpected workbook row retained for owner inspection');
  }
}
console.log(JSON.stringify({commit:fixture.commit,authenticated:true,scoredAccounting:true,workpapers:['payroll','retail','business'],freshSessionReopen:true,isolatedFixtureRowsRemoved:true}));
