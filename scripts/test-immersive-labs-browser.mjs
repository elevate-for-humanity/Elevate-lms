import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { PerspectiveCamera, Vector3 } from 'three';

// Exact source, real Three/Fiber/WebGL, software-rendered Chromium. No
// credentials, production URLs, paid services, connections or DB mutations.
const expect = playwrightExpect.configure({ timeout: 15000 });
const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = resolve(root, 'tests/fixtures/immersive-labs');
const temp = await mkdtemp(join(tmpdir(), 'immersive-labs-'));
const artifacts = resolve(root, 'test-results/immersive-labs');
let server, browser, lastPage;
const results = [];

async function activate(page, locator, mobile) {
  if (mobile) await locator.tap();
  else { await locator.focus(); await page.keyboard.press('Enter'); }
}

async function raycast(page, selector, mobile) {
  const canvas = page.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  // OrbitControls and Drei project the mesh-center label after camera fit.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const marker = page.locator(selector);
  await expect(marker).toBeVisible();
  const box = await marker.boundingBox();
  const scene = await canvas.boundingBox();
  assert.ok(box && scene, 'missing projected mesh center');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  assert.ok(x > scene.x && y > scene.y && x < scene.x + scene.width && y < scene.y + scene.height, 'mesh target outside canvas');
  // No click handler is attached to the pointer-transparent label. This input
  // travels through the actual canvas raycaster, not an injected React callback.
  if (mobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function setup(base, lab, mobile, unavailable = null) {
  const context = await browser.newContext({
    viewport: mobile ? { width:390, height:844 } : { width:1280, height:900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor:1, reducedMotion:'reduce',
  });
  const page = await context.newPage();
  lastPage = page;
  const errors = [], blocked = [], posts = [];
  page.on('pageerror', error => errors.push(error.message));
  // In the isolated accounting exercise, capture the actual scoring request
  // but refuse it: this fixture has no authenticated learner, and must not
  // manufacture a grade or save a row.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(base).origin) {
      blocked.push(url.origin);
      return route.abort();
    }
    if (request.method() === 'POST' && url.pathname === '/api/learner/interactions') {
      posts.push(request.postDataJSON());
      return route.fulfill({ status:503, contentType:'application/json', body:JSON.stringify({ error:'Isolated browser fixture: no authenticated learner' }) });
    }
    if (request.method() !== 'GET') {
      blocked.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  if (unavailable) await page.addInitScript(mode => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
      if (/webgl/i.test(kind)) {
        if (mode === 'throw') throw new Error('WebGL disabled by isolated test');
        return null;
      }
      return original.call(this, kind, ...args);
    };
  }, unavailable);
  await page.goto(new URL('?lab='+lab,base).href);
  const metadata = JSON.parse(await page.getByTestId('fixture-metadata').textContent());
  if (metadata.kind === 'beauty') {
    // Beauty's active practice slide mounts its mannequin directly; unlike
    // the office workspaces, its implementation does not have an opt-in toggle.
    await expect(page.getByRole('button',{name:'Check area and decision'})).toBeVisible();
  } else {
    const toggle = metadata.kind === 'transfer' ? 'Explore accounting model in 3D' : 'Explore in 3D';
    await expect(page.getByRole('button',{name:toggle})).toBeVisible();
    assert.equal(await page.locator('canvas').count(),0,'3D initialization must be opt-in');
  }
  return {context,page,errors,blocked,posts,metadata};
}

async function realCanvas(page) {
  await expect(page.locator('canvas')).toBeVisible();
  await expect.poll(() => page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    return Boolean(gl && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0);
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);
}

async function openRoom(page, mobile) {
  await activate(page,page.getByRole('button',{name:'Explore in 3D'}),mobile);
  await realCanvas(page);
  await expect(page.locator('[data-immersive-station]').first()).toBeVisible();
  await expect.poll(() => page.locator('canvas').evaluate(canvas => canvas.width / canvas.clientWidth)).toBeLessThanOrEqual(1.55);
  await expect.poll(() => page.evaluate(() => {
    const bounds=document.querySelector('canvas').getBoundingClientRect();
    return [...document.querySelectorAll('[data-immersive-station]')].every(label => {
      const box=label.getBoundingClientRect();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      return x>=bounds.left && x<=bounds.right && y>=bounds.top && y<=bounds.bottom;
    });
  })).toBe(true);
}

// These original components do not expose projected marker DOM attributes.
// Project the known authored mesh center using their actual initial camera
// contract; input still travels through Chromium's real canvas raycaster.
async function raycastWorld(page, position, cameraPosition, mobile) {
  const canvas = page.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const box = await canvas.boundingBox();
  assert.ok(box, '3D canvas bounds unavailable');
  const camera = new PerspectiveCamera(45, box.width / box.height, 0.1, 1000);
  camera.position.set(...cameraPosition);
  camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  const projected = new Vector3(...position).project(camera);
  assert.ok(Math.abs(projected.x)<1 && Math.abs(projected.y)<1, 'authored mesh target outside the viewport');
  const x = box.x + (projected.x + 1) * box.width / 2;
  const y = box.y + (1 - projected.y) * box.height / 2;
  if (mobile) await page.touchscreen.tap(x,y);
  else await page.mouse.click(x,y);
}

async function focusStation(page,mobile) {
  await activate(page,page.getByRole('button',{name:'Focus selected station'}),mobile);
  await expect(page.getByRole('button',{name:'Show entire room'})).toBeVisible();
  await page.locator('canvas').scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const lab=new URL(page.url()).searchParams.get('lab');
  await page.screenshot({path:join(artifacts,lab+'-'+(mobile?'mobile':'desktop')+'-real-room.png')});
}

async function retail(page,mobile) {
  // A distinct authored case, not a static decorative room.
  await page.getByLabel('Practice case').selectOption('1');
  await openRoom(page,mobile);
  await activate(page,page.getByRole('button',{name:/Make a decision/}),mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-choice="0"]',mobile);
  await expect(page.getByLabel('Product cost',{exact:true})).toBeChecked();
  await raycast(page,'[data-immersive-choice="1"]',mobile);
  await expect(page.getByLabel('Selling price, excluding tax')).toBeChecked();
  await activate(page,page.getByRole('button',{name:/Work the calculations/}),mobile);
  await raycast(page,'[data-immersive-evidence="0"]',mobile);
  const margin=page.getByLabel('Regular gross margin (%)');
  await expect(margin).toBeFocused();
  await margin.fill('40');
  await page.getByLabel('Discounted price before tax ($)').fill('36');
  await page.getByLabel('Receipt total including tax ($)').fill('38.52');
  // Real WebGL context loss must preserve the original form, not erase it.
  const lost=await page.locator('canvas').evaluate(canvas=>{
    const extension=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!extension) return false;
    extension.loseContext(); return true;
  });
  assert.equal(lost,true,'WebGL context loss extension is required for the test');
  await expect(page.getByText('The 3D connection was lost.',{exact:false})).toBeVisible();
  await expect(margin).toHaveValue('40');
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(page.getByLabel('Selling price, excluding tax')).toBeChecked();
  await page.getByLabel('Explain your decision and show your working').fill('The net selling price excludes sales tax and is the gross margin denominator.');
  await activate(page,page.getByRole('button',{name:'Check this case'}),mobile);
  await expect(page.getByText('This case meets the self-check.')).toBeVisible();
  await activate(page,page.getByRole('button',{name:'Add this attempt to Practice 3'}),mobile);
  await expect(page.getByTestId('fixture-record')).toContainText('Case B');
  await expect(page.getByTestId('fixture-record')).toContainText('Receipt total including tax ($): 38.52');
}

async function accounting(page,mobile,posts) {
  await openRoom(page,mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-choice="1"]',mobile);
  await expect(page.getByRole('button',{name:'Debit Cash $1,200; Credit Equipment $1,200'})).toHaveAttribute('aria-pressed','true');
  await raycast(page,'[data-immersive-choice="0"]',mobile);
  await expect(page.getByRole('button',{name:'Debit Equipment $1,200; Credit Cash $1,200'})).toHaveAttribute('aria-pressed','true');
  await activate(page,page.getByRole('button',{name:/Audit the month-end file/}),mobile);
  await raycast(page,'[data-immersive-evidence="duplicate-deposit"]',mobile);
  const deposit=page.locator('[id$="-file-check-duplicate-deposit"]');
  await expect(deposit).toBeFocused();
  await activate(page,deposit.getByRole('button',{name:'Defect — act on it'}),mobile);
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(deposit.getByRole('button',{name:'Defect — act on it'})).toHaveAttribute('aria-pressed','true');
  assert.equal(posts.length,0);
  // Complete the actual authored capstone and capture its original API shape.
  const groups=page.getByRole('group');
  for (const i of [1,3,4]) await activate(page,groups.nth(i).getByRole('button').first(),mobile);
  await groups.nth(2).getByRole('spinbutton').fill('7600');
  for (const [i,defect] of [true,true,false,false,true].entries()) {
    await activate(page,groups.nth(5).getByRole('button',{name:defect?'Defect — act on it':'Serviceable'}).nth(i),mobile);
  }
  await activate(page,page.getByRole('button',{name:'Score my attempt'}),mobile);
  await expect(page.getByText('Isolated browser fixture: no authenticated learner')).toBeVisible();
  assert.deepEqual(posts,[{
    courseId:'synthetic-course',lessonId:'synthetic-lesson',interactionId:'synthetic-simulation',
    interactionType:'simulation',responses:[0,0,7600,0,0,1,1,0,0,1],
  }]);
}

async function business(page,mobile) {
  await openRoom(page,mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-evidence="rent-variable"]',mobile);
  const rent=page.locator('[id$="-cost-classification-rent-variable"]');
  await expect(rent).toBeFocused();
  await activate(page,rent.getByRole('button',{name:'Defect — act on it'}),mobile);
  await activate(page,page.getByRole('button',{name:/Compute the break-even/}),mobile);
  const amount=page.getByRole('spinbutton');
  await amount.fill('100');
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(amount.first()).toHaveValue('100');
  await expect(rent.getByRole('button',{name:'Defect — act on it'})).toHaveAttribute('aria-pressed','true');
}

// The published Business & Entrepreneurship chapter is a formative workbook,
// not the separately authored scored operations simulation. Exercise both.
async function businessWorkbook(page,mobile,posts) {
  await page.getByLabel('Practice case').selectOption('2');
  await openRoom(page,mobile);
  await activate(page,page.getByRole('button',{name:/Make a decision/}),mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-choice="1"]',mobile);
  await expect(page.getByLabel('Revise the plan or verified capacity and recalculate')).toBeChecked();
  await activate(page,page.getByRole('button',{name:/Work the calculations/}),mobile);
  await raycast(page,'[data-immersive-evidence="0"]',mobile);
  const contribution=page.getByLabel('Contribution per unit ($)');
  await expect(contribution).toBeFocused();
  await contribution.fill('30');
  await page.getByLabel('Whole units to break even').fill('84');
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(page.getByLabel('Practice case')).toHaveValue('2');
  await expect(contribution).toHaveValue('30');
  await page.getByLabel('Explain your decision and show your working').fill('Check the 84-unit break-even against verified staff capacity before promising the forecast.');
  await activate(page,page.getByRole('button',{name:'Check this case'}),mobile);
  await expect(page.getByText('This case meets the self-check.')).toBeVisible();
  await activate(page,page.getByRole('button',{name:'Add this attempt to Practice 3'}),mobile);
  await expect(page.getByTestId('fixture-record')).toContainText('Case C');
  await expect(page.getByTestId('fixture-record')).toContainText('Whole units to break even: 84');
  await expect(page.getByTestId('fixture-record')).toContainText('Formative practice only; instructor project review is separate.');
  assert.deepEqual(posts,[],'The published formative project must not submit a scored interaction');
}

async function payroll(page,mobile,posts) {
  await openRoom(page,mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-evidence="net"]',mobile);
  const net=page.getByLabel('Net pay ($)',{exact:true});
  await expect(net).toBeFocused();
  await net.fill('2880');
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(net).toHaveValue('2880');
  await expect(page.getByRole('button',{name:'Add workpaper to Practice 1'})).toBeDisabled();
  for(const [i,value] of [2880,3888,3600,720,2880,288,288,2880,2880,720,288,1008].entries())
    await page.getByRole('spinbutton').nth(i).fill(String(value));
  await activate(page,page.getByRole('button',{name:'Check payroll workpaper'}),mobile);
  await expect(page.getByText('The figures reconcile to the source register.')).toBeVisible();
  await activate(page,page.getByRole('button',{name:'Add workpaper to Practice 1'}),mobile);
  await expect(page.getByTestId('fixture-record')).toContainText('Payroll workpaper — Independent practice');
  await expect(page.getByTestId('fixture-record')).toContainText('Net pay: $2880.00');
  await expect(page.getByTestId('fixture-record')).toContainText('Formative workpaper; instructor review is separate.');
  assert.deepEqual(posts,[],'Payroll practice must not manufacture a grade');
}

const domainLabs = ['scenario-cosmetology','scenario-barber','scenario-esthetics','scenario-nail',
  'scenario-financial','scenario-hipaa','scenario-osha','scenario-welding','scenario-ai'];
const beautyLabs = ['beauty-barber','beauty-cosmetology','beauty-esthetics','beauty-nail'];
const stationButton = (page, title, index) => page.getByRole('button', {name:`${index+1}. ${title}`,exact:true});

async function domainScenario(page,mobile,posts,metadata) {
  const {config,environmentTitle} = metadata;
  await expect(page.getByRole('region',{name:environmentTitle})).toBeVisible();
  await openRoom(page,mobile);
  const decision = config.steps.find(step=>step.kind==='decide');
  assert.ok(decision,'authored scenario requires a decision for this fixture');
  const decisionForm=page.locator(`[id$="-${decision.id}"]`);
  await activate(page,stationButton(page,decision.title,config.steps.indexOf(decision)),mobile);
  await focusStation(page,mobile);
  await raycast(page,'[data-immersive-choice="0"]',mobile);
  await expect(decisionForm.getByRole('button',{name:decision.options[0],exact:true})).toHaveAttribute('aria-pressed','true');
  // The keyboard/touch control changes the exact same response as the mesh.
  await activate(page,decisionForm.getByRole('button',{name:decision.options[1],exact:true}),mobile);
  await expect(decisionForm.getByRole('button',{name:decision.options[1],exact:true})).toHaveAttribute('aria-pressed','true');
  const inspect = config.steps.find(step=>step.kind==='inspect');
  if (inspect) {
    await activate(page,stationButton(page,inspect.title,config.steps.indexOf(inspect)),mobile);
    await raycast(page,`[data-immersive-evidence="${inspect.items[0].id}"]`,mobile);
    await expect(page.locator(`[id$="-${inspect.id}-${inspect.items[0].id}"]`)).toBeFocused();
  }
  await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),mobile);
  await expect(decisionForm.getByRole('button',{name:decision.options[1],exact:true})).toHaveAttribute('aria-pressed','true');
  const expected=[];
  const groups=page.getByRole('group');
  for (const [index,step] of config.steps.entries()) {
    const group=groups.nth(index);
    if(step.kind==='decide') {
      await activate(page,group.getByRole('button',{name:step.options[step.correct],exact:true}),mobile);
      expected.push(step.correct);
    } else if(step.kind==='calculate') {
      await group.getByRole('spinbutton').fill(String(step.answer));
      expected.push(Math.max(0,Math.round(step.answer*(step.responseScale??1))));
    } else {
      for(const [itemIndex,item] of step.items.entries()) {
        await activate(page,group.getByRole('button',{name:item.defect?'Defect — act on it':'Serviceable',exact:true}).nth(itemIndex),mobile);
        expected.push(Number(item.defect));
      }
    }
  }
  assert.deepEqual(posts,[],'no scoring request before an explicit submission');
  await activate(page,page.getByRole('button',{name:'Score my attempt'}),mobile);
  await expect(page.getByText('Isolated browser fixture: no authenticated learner')).toBeVisible();
  assert.deepEqual(posts,[{courseId:'synthetic-course',lessonId:'synthetic-lesson',interactionId:'synthetic-simulation',interactionType:'simulation',responses:expected}]);
  await expect(page.getByText(/^Passed at/)).toHaveCount(0);
}

async function beautyPractice(page,mobile,posts,metadata) {
  const {lab,targetLabel,wrongLabel,targetPosition}=metadata;
  await realCanvas(page);
  await activate(page,page.getByRole('button',{name:wrongLabel,exact:true}),mobile);
  const choice=page.getByRole('radio',{name:lab.choices[lab.correctIndex],exact:true});
  if(mobile) await choice.tap();
  else {await choice.focus();await page.keyboard.press('Space');}
  await activate(page,page.getByRole('button',{name:'Check area and decision'}),mobile);
  await expect(page.getByText(/^Recheck the selected area/)).toBeVisible();
  await raycastWorld(page,targetPosition,[2.4,1.6,2.6],mobile);
  await expect(page.getByRole('button',{name:targetLabel,exact:true})).toHaveAttribute('aria-pressed','true');
  await activate(page,page.getByRole('button',{name:'Check area and decision'}),mobile);
  await expect(page.getByText(/^Correct area and decision/)).toBeVisible();
  const explanation=page.getByLabel('My practice explanation and plan (at least 20 characters)');
  await explanation.fill('I will follow the authored label checks and ask the qualified trainer to review my preparation.');
  // A portrait/landscape change must not remount the task or erase its work.
  const viewport=page.viewportSize();
  await page.setViewportSize(mobile?{width:844,height:390}:{width:1000,height:800});
  await expect(choice).toBeChecked();
  await expect(explanation).toHaveValue('I will follow the authored label checks and ask the qualified trainer to review my preparation.');
  await page.setViewportSize(viewport);
  await realCanvas(page);
  await activate(page,page.getByRole('button',{name:'Save practice summary to workbook'}),mobile);
  await expect(page.getByTestId('fixture-record')).toContainText(lab.title);
  await expect(page.getByTestId('fixture-record')).toContainText('Selected area: '+targetLabel);
  await expect(page.getByTestId('fixture-record')).toContainText('Formative rehearsal only; no workplace hours, practical sign-off or credential awarded.');
  assert.deepEqual(posts,[],'a beauty rehearsal must not manufacture a grade');
}

async function accountingTransfer(page,mobile,posts,metadata) {
  const {task,expected}=metadata;
  await activate(page,page.getByRole('button',{name:'Explore accounting model in 3D'}),mobile);
  await realCanvas(page);
  await raycastWorld(page,[-2.15,0.18,0],[0,4,7],mobile);
  await expect(page.getByLabel('Destination blocks transferred')).toHaveText('1');
  await activate(page,page.getByRole('button',{name:'Return one block'}),mobile);
  await expect(page.getByLabel('Destination blocks transferred')).toHaveText('0');
  await raycastWorld(page,[-2.15,0.18,0],[0,4,7],mobile);
  await expect(page.getByLabel('Destination blocks transferred')).toHaveText('1');
  await activate(page,page.getByRole('button',{name:'Close accounting model'}),mobile);
  for(let i=1;i<task.requiredUnits;i++) await activate(page,page.getByRole('button',{name:'Transfer one block'}),mobile);
  for(const [index,field] of task.fields.entries()) await page.getByLabel(field.label,{exact:true}).fill(String(expected[index]));
  await page.getByLabel('Explain the accounts and source evidence').fill('The source receipt supports an exchange of cash for a supplies asset; no supplies have been consumed.');
  await activate(page,page.getByRole('button',{name:'Check accounting practice'}),mobile);
  await expect(page.getByText('Your transfer and figures match this fictional case.')).toBeVisible();
  await activate(page,page.getByRole('button',{name:'Explore accounting model in 3D'}),mobile);
  await realCanvas(page);
  await expect(page.getByLabel('Destination blocks transferred')).toHaveText(String(task.requiredUnits));
  await activate(page,page.getByRole('button',{name:'Close accounting model'}),mobile);
  await activate(page,page.getByRole('button',{name:'Add accounting attempt to workbook'}),mobile);
  await expect(page.getByTestId('fixture-record')).toContainText(task.title);
  await expect(page.getByTestId('fixture-record')).toContainText('Formative practice only; no financial posting, course grade, hours or instructor approval.');
  assert.deepEqual(posts,[],'the transfer model must not post financial records or grades');
}


try {
  await mkdir(artifacts,{recursive:true});
  await writeFile(join(temp,'input.css'),'@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
  execFileSync(process.execPath,[
    resolve(root,'node_modules/tailwindcss/lib/cli.js'),'-c',resolve(root,'apps/lms/tailwind.config.js'),
    '--content',resolve(root,'components/lms/**/*.tsx')+','+join(fixture,'**/*.tsx'),
    '-i',join(temp,'input.css'),'-o',join(temp,'fixture.css'),'--minify',
  ],{cwd:root,stdio:'inherit'});
  const config={configFile:false,root:fixture,publicDir:false,
    resolve:{alias:{'@':root,'fixture-styles':join(temp,'fixture.css')}},
    css:{postcss:{plugins:[]}},esbuild:{jsx:'automatic'},
    build:{outDir:join(temp,'dist'),emptyOutDir:true},
    preview:{host:'127.0.0.1',port:0}};
  await build(config);
  server=await preview(config);
  const base=server.resolvedUrls.local[0];
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader'],
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const labs={retail,accounting,business,payroll,'business-workbook':businessWorkbook,
    ...Object.fromEntries(domainLabs.map(lab=>[lab,domainScenario])),
    ...Object.fromEntries(beautyLabs.map(lab=>[lab,beautyPractice])),
    'accounting-transfer':accountingTransfer};
  for (const mobile of [false,true]) for (const [lab,test] of Object.entries(labs)) {
    const {context,page,errors,blocked,posts,metadata}=await setup(base,lab,mobile);
    const name=lab+'-'+(mobile?'mobile-touch':'desktop-keyboard');
    try {
      await test(page,mobile,posts,metadata);
      assert.deepEqual(errors,[],name+' unexpected runtime errors');
      assert.deepEqual(blocked,[],name+' attempted non-fixture requests');
      await page.screenshot({path:join(artifacts,name+'.png'),fullPage:true});
      results.push(name);
    } catch(error) {
      await page.screenshot({path:join(artifacts,name+'-failed.png'),fullPage:true}).catch(()=>{});
      throw error;
    } finally { await context.close(); lastPage=undefined; }
  }
  for (const mode of ['null','throw']) {
    const fallback=await setup(base,'retail',false,mode);
    const name='webgl-unavailable-'+mode;
    try {
      await activate(fallback.page,fallback.page.getByRole('button',{name:'Explore in 3D'}),false);
      // Real HTML-canvas support with unavailable WebGL must have a visible
      // status outside the canvas, not an invisible Canvas fallback child.
      await expect(fallback.page.getByText(/3D (is )?unavailable/)).toBeVisible();
      await expect(fallback.page.locator('canvas')).toHaveCount(0);
      await activate(fallback.page,fallback.page.getByRole('button',{name:/Work the calculations/}),false);
      await fallback.page.getByLabel('Regular gross margin (%)').fill('40');
      await activate(fallback.page,fallback.page.getByRole('button',{name:'Close 3D workspace'}),false);
      await expect(fallback.page.getByLabel('Regular gross margin (%)')).toHaveValue('40');
      assert.deepEqual(fallback.blocked,[]);
      assert.deepEqual(fallback.errors,[],name+' unexpected runtime errors');
      await fallback.page.screenshot({path:join(artifacts,name+'.png'),fullPage:true});
      results.push(name);
    } catch(error) {
      await fallback.page.screenshot({path:join(artifacts,name+'-failed.png'),fullPage:true}).catch(()=>{});
      throw error;
    } finally { await fallback.context.close(); lastPage=undefined; }
  }
  // Exercise each newly introduced model family's actual unavailable-GPU
  // path as well as the original business workspace fallback above.
  for (const lab of [...beautyLabs,'accounting-transfer','scenario-hipaa']) {
    const fallback=await setup(base,lab,true,'null');
    const name=lab+'-webgl-unavailable';
    try {
      const {page,metadata}=fallback;
      if(metadata.kind==='beauty') {
        await expect(page.getByText(/3D view could not load/).first()).toBeVisible();
        await activate(page,page.getByRole('button',{name:metadata.targetLabel,exact:true}),true);
        await expect(page.getByRole('button',{name:metadata.targetLabel,exact:true})).toHaveAttribute('aria-pressed','true');
      } else if(metadata.kind==='transfer') {
        await activate(page,page.getByRole('button',{name:'Explore accounting model in 3D'}),true);
        await expect(page.getByText(/3D is unavailable on this device/)).toBeVisible();
        await activate(page,page.getByRole('button',{name:'Transfer one block'}),true);
        await expect(page.getByLabel('Destination blocks transferred')).toHaveText('1');
      } else {
        await activate(page,page.getByRole('button',{name:'Explore in 3D'}),true);
        await expect(page.getByText(/3D (is )?unavailable/)).toBeVisible();
        await activate(page,page.getByRole('button',{name:'Close 3D workspace'}),true);
        const first=metadata.config.steps[0];
        await activate(page,page.getByRole('button',{name:first.options[first.correct],exact:true}),true);
        await expect(page.getByRole('button',{name:first.options[first.correct],exact:true})).toHaveAttribute('aria-pressed','true');
      }
      await expect(page.locator('canvas')).toHaveCount(0);
      assert.deepEqual(fallback.posts,[]);
      assert.deepEqual(fallback.blocked,[]);
      assert.deepEqual(fallback.errors,[],name+' unexpected runtime errors');
      await page.screenshot({path:join(artifacts,name+'.png'),fullPage:true});
      results.push(name);
    } catch(error) {
      await fallback.page.screenshot({path:join(artifacts,name+'-failed.png'),fullPage:true}).catch(()=>{});
      throw error;
    } finally {await fallback.context.close();lastPage=undefined;}
  }
  assert.equal(results.length,Object.keys(labs).length*2+beautyLabs.length+4,'Every planned real-render and GPU-fallback case must execute');
  await writeFile(join(artifacts,'results.json'),JSON.stringify({mode:'isolated real Chromium WebGL (software)',passed:results,authenticated:false},null,2));
  console.log('Verified immersive real-render scenarios:',results.join(', '));
} catch(error) {
  await writeFile(join(artifacts,'results.json'),JSON.stringify({mode:'isolated real Chromium WebGL (software)',passed:results,authenticated:false,failure:String(error)},null,2)).catch(()=>{});
  if(lastPage) await lastPage.screenshot({path:join(artifacts,'unexpected-failure.png'),fullPage:true}).catch(()=>{});
  throw error;
} finally {
  if(browser) await browser.close();
  if(server) await new Promise(resolve=>server.httpServer.close(resolve));
  await rm(temp,{recursive:true,force:true});
}
