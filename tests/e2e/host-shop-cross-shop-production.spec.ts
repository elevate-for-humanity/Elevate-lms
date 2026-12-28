import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { waitForHydratedForm } from './helpers/form-hydration';
import { appOrigin } from './helpers/app-origins';

// This suite runs against the QA-served LMS: the app is served locally from
// the attested release source, backed by the isolated QA project
// (elevate-lms-qa), where the disposable fixtures live. It never targets or
// writes to production; the workflow's production legs are read-only
// /api/ready attestations of the serving release, kept outside this spec.
const BASE = appOrigin('lms');
const fields = [
  'phone','apprentice_phone','apprentice_notes','shop_notes','admin_notes',
  'message','application','intake','financial','date_of_birth','government_id',
  'placement','address','host_shop_id','apprentice_id',
];
type Shop = { email:string; password:string; studentEmail:string; matchId:string };
function configured(): [Shop,Shop] {
  const a:Shop={email:process.env.QA_SHOP_A_EMAIL||'',password:process.env.QA_SHOP_A_PASSWORD||'',
    studentEmail:process.env.QA_SHOP_A_STUDENT_EMAIL||'',matchId:process.env.QA_SHOP_A_MATCH_ID||''};
  const b:Shop={email:process.env.QA_SHOP_B_EMAIL||'',password:process.env.QA_SHOP_B_PASSWORD||'',
    studentEmail:process.env.QA_SHOP_B_STUDENT_EMAIL||'',matchId:process.env.QA_SHOP_B_MATCH_ID||''};
  for(const [name,s] of [['A',a],['B',b]] as const)
    expect(Object.values(s).every(Boolean), 'Missing disposable Shop '+name+' identity').toBe(true);
  expect(a.email).not.toBe(b.email);
  expect(a.matchId).not.toBe(b.matchId);
  return [a,b];
}
async function signIn(context:BrowserContext,shop:Shop):Promise<Page> {
  const page=await context.newPage();
  const res=await page.goto(BASE+'/login',{waitUntil:'domcontentloaded'});
  expect(res?.status()).toBeLessThan(500);
  const email=page.locator('input[type="email"],input[name="email"]').first();
  const password=page.locator('input[type="password"]').first();
  await expect(email).toBeVisible();
  await expect(password).toBeVisible();
  const submit=page.locator('button[type="submit"]').first();
  await waitForHydratedForm(submit, 30_000);
  await email.fill(shop.email);
  await password.fill(shop.password);
  await submit.click();
  await expect.poll(()=>new URL(page.url()).pathname,{timeout:60_000}).not.toMatch(/\/login(?:\/|$)/);
  await expect(page.locator('[data-elevate-dashboard-content]:visible')).toBeVisible({timeout:30_000});
  return page;
}

// Playwright transport errors can include the authenticated Cookie header.
// A failed read or write must fail the check without printing session data.
async function matchRequest(page:Page, suffix:string, mutate=false) {
  const url=BASE+'/api/host-shop/match-requests'+suffix;
  const options={failOnStatusCode:false, maxRedirects:0, timeout:15_000};
  try {
    if (mutate) return await page.request.patch(url,{
      ...options, data:{status:'approved',shop_notes:'QA unauthorized update - must not persist'},
    });
    return await page.request.get(url,options);
  } catch {
    throw new Error('Host Shop '+(mutate?'mutation':'read')+' transport failed');
  }
}
function assertMinimal(record:any,expectedId:string,studentEmail:string) {
  expect(record).toBeTruthy();
  expect(record.id).toBe(expectedId);
  expect(record.apprentice?.email).toBe(studentEmail);
  expect(record.program_slug).toBe('barber-apprenticeship');
  expect(Object.keys(record).sort()).toEqual(['apprentice','created_at','id','program_slug','status']);
  expect(Object.keys(record.apprentice).sort()).toEqual(['email','full_name']);
  const serialized=JSON.stringify(record);
  for (const field of fields) expect(serialized).not.toContain('"'+field+'"');
  expect(serialized).not.toContain('Sensitive fixture');
}
test('separate approved Host Shop identities cannot read or mutate the other shop',async({
  browser, viewport, userAgent, deviceScaleFactor, hasTouch, isMobile,
})=>{
  // Fail loud on any non-QA binding, mirroring the fixture guard: this
  // suite must never aim authenticated fixture traffic at production.
  expect(process.env.QA_CROSS_SHOP_ACCEPTANCE, 'Cross-shop suite requires its isolated QA lifecycle').toBe('1');
  expect(BASE, 'Cross-shop suite must never target the production LMS origin').not.toBe('https://lms.elevateforhumanity.org');
  expect(BASE).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):3002$/);
  expect(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://missing-supabase-url.invalid').hostname,
    'Cross-shop fixtures must bind the isolated QA project').toBe('isdgjcdabhxxozarmxta.supabase.co');
  const shops=configured();
  // Keep two independent cookie jars for both directions. No third or
  // fourth login is needed to re-read the targeted row after each denial.
  test.setTimeout(120_000);
  const contexts:BrowserContext[]=[];
  try {
    const pages:Page[]=[];
    for (const shop of shops) {
      const context=await browser.newContext({
        viewport, userAgent, deviceScaleFactor, hasTouch, isMobile, serviceWorkers:'block',
      });
      contexts.push(context);
      pages.push(await signIn(context,shop));
    }
    for (let i=0;i<2;i++){
      const own=shops[i],other=shops[1-i];
      const page=pages[i];
      const roster=await page.goto(BASE+'/host-shop/dashboard/apprentices',{waitUntil:'domcontentloaded'});
      expect(roster?.status()).toBe(200);
      await expect(page.locator('main').last()).toContainText(own.studentEmail,{timeout:20_000});
      await expect(page.locator('main').last()).not.toContainText(other.studentEmail);
      const list=await matchRequest(page,'?status=all');
      expect(list.status()).toBe(200);
      const data=await list.json();
      expect(Array.isArray(data.requests)).toBe(true);
      const ownRow=data.requests.find((x:any)=>x.id===own.matchId);
      assertMinimal(ownRow,own.matchId,own.studentEmail);
      expect(data.requests.some((x:any)=>x.id===other.matchId)).toBe(false);
      const detail=await matchRequest(page,'/'+own.matchId);
      expect(detail.status()).toBe(200);
      assertMinimal((await detail.json()).request,own.matchId,own.studentEmail);
      const forbidden=await matchRequest(page,'/'+other.matchId);
      expect([403,404]).toContain(forbidden.status());
      const mutation=await matchRequest(page,'/'+other.matchId,true);
      expect([403,404]).toContain(mutation.status());
      // Verify the actual MUTATION TARGET using its authorized shop identity.
      // Checking only the attacker's own record cannot catch a forbidden write.
      const verify=await matchRequest(pages[1-i],'/'+other.matchId);
      expect(verify.status()).toBe(200);
      const targetRecord=(await verify.json()).request;
      assertMinimal(targetRecord,other.matchId,other.studentEmail);
      expect(targetRecord.status).toBe('pending');
      await page.screenshot({path:test.info().outputPath('host-shop-'+i+'-roster.png')});
    }
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
  }
});
