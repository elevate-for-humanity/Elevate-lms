import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { chromium, expect as playwrightExpect } from '@playwright/test';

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
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor:1,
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
  await expect(page.getByRole('button',{name:'Explore in 3D'})).toBeVisible();
  assert.equal(await page.locator('canvas').count(),0,'3D initialization must be opt-in');
  return {context,page,errors,blocked,posts};
}

async function openRoom(page, mobile) {
  await activate(page,page.getByRole('button',{name:'Explore in 3D'}),mobile);
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.locator('[data-immersive-station]').first()).toBeVisible();
  await expect.poll(() => page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    return Boolean(gl && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0 && gl.drawingBufferWidth / canvas.clientWidth <= 1.55);
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);
  await expect.poll(() => page.evaluate(() => {
    const bounds=document.querySelector('canvas').getBoundingClientRect();
    return [...document.querySelectorAll('[data-immersive-station]')].every(label => {
      const box=label.getBoundingClientRect();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      return x>=bounds.left && x<=bounds.right && y>=bounds.top && y<=bounds.bottom;
    });
  })).toBe(true);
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
  for (const mobile of [false,true]) for (const [lab,test] of Object.entries({retail,accounting,business,payroll,'business-workbook':businessWorkbook})) {
    const {context,page,errors,blocked,posts}=await setup(base,lab,mobile);
    const name=lab+'-'+(mobile?'mobile-touch':'desktop-keyboard');
    try {
      await test(page,mobile,posts);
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
