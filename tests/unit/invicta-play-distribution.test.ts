// @vitest-environment node
import {test} from 'vitest';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isInvictaPlayPath,isInvictaPlayRequest,isPlayCommerceOrPaidMutation,buildPlaySignInUrl,isExactPlayPostLoginReturn,INVICTA_PLAY_PATH,playRunActionFromPath,INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH,playActionsEnabled,isPlayUsageOpening,isPlayActionPath,INVICTA_PLAY_BILLING_PATH,isPlayBillingPath} from '@/lib/invicta/play-distribution';
test('dedicated Play paths and no false scope prefix',()=>{assert.ok(isInvictaPlayPath('/apps/invicta/play'));assert.ok(isInvictaPlayPath('/apps/invicta/play/delete-account'));assert.ok(!isInvictaPlayPath('/apps/invicta/playground'));assert.ok(!isInvictaPlayPath('/apps/invicta/studio'));});
test('INVICTA_PLAY_ACTIONS switch: only true/1 is on, unset is off (owner ruling, Dec 27, 2026, 06:16 ET)',()=>{
  assert.ok(playActionsEnabled('true'));assert.ok(playActionsEnabled('1'));
  for(const v of ['false','0','yes','',null,undefined])assert.ok(!playActionsEnabled(v),String(v));
  const saved=process.env.INVICTA_PLAY_ACTIONS;delete process.env.INVICTA_PLAY_ACTIONS;
  try{assert.ok(!playActionsEnabled());assert.ok(!playActionsEnabled(undefined));}finally{if(saved!==undefined)process.env.INVICTA_PLAY_ACTIONS=saved;}
});
const COMMERCE_PATHS=['/store/apps/invicta','/checkout/paypal','/api/store/cart-checkout','/api/apps/upgrade','/api/checkout/session','/api/apps/invicta/checkout','/api/apps/invicta/start-trial','/apps/invicta/start-trial','/apps/invicta','/api/apps/invicta/plugins/course-builder/trial'];
const USAGE_OPENINGS:Array<[string,string]>=[
  ['/api/apps/invicta/jobs','POST'],['/api/apps/invicta/chat','POST'],
  ['/apps/invicta/studio','GET'],['/apps/invicta/studio/session','GET'],
  ['/api/apps/invicta/play/runs/123e4567-e89b-12d3-a456-426614174000/approve','POST'],
  ['/api/apps/invicta/play/runs/123e4567-e89b-12d3-a456-426614174000/reject','POST'],
  ['/api/apps/invicta/play/runs/123e4567-e89b-12d3-a456-426614174000/rerun','POST'],
  ['/api/apps/invicta/play/push-subscription','POST'],['/api/apps/invicta/ideas/act','POST'],['/api/apps/invicta/goals','POST'],
];
const ALWAYS_OPEN:Array<[string,string]>=[
  ['/api/apps/invicta/play','POST'],['/api/apps/invicta/jobs','GET'],['/api/apps/invicta/chat','GET'],
  ['/apps/invicta/play','GET'],['/apps/invicta/play/delete-account','GET'],['/apps/invicta/play/privacy','GET'],
];
test('Play guard seals commerce in BOTH switch states: store, checkout, upgrade and trial starts stay blocked for every method',()=>{
  const play=new Headers({referer:'https://www.elevateforhumanity.org/apps/invicta/play/privacy'}),web=new Headers({referer:'https://www.elevateforhumanity.org/apps/invicta/studio'});
  assert.ok(isInvictaPlayRequest(play));assert.ok(!isInvictaPlayRequest(web));assert.ok(!isInvictaPlayRequest(new Headers({referer:'https://evil.example/apps/invicta/play'})));
  for(const playActionsEnabled of [false,true])
    for(const path of COMMERCE_PATHS)
      for(const method of ['GET','POST'])assert.ok(isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled}),path+' '+method+' actions='+playActionsEnabled);
});
test('switch OFF (the submitted state): every product-use opening is blocked, exactly the pre-unblock behavior',()=>{
  for(const [path,method] of USAGE_OPENINGS){
    assert.ok(isPlayUsageOpening(path,method),path);
    assert.ok(isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled:false}),path+' '+method);
  }
  // The paths the submitted app itself uses were never openings and stay reachable.
  for(const [path,method] of ALWAYS_OPEN)assert.ok(!isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled:false}),path+' '+method);
  // Default (no option, env unset) is OFF.
  const saved=process.env.INVICTA_PLAY_ACTIONS;delete process.env.INVICTA_PLAY_ACTIONS;
  try{assert.ok(isPlayCommerceOrPaidMutation('/api/apps/invicta/jobs','POST'));}finally{if(saved!==undefined)process.env.INVICTA_PLAY_ACTIONS=saved;}
});
test('switch ON (approval day): the unblock matrix — chat, jobs, studio and the Play action routes are open, commerce still sealed',()=>{
  for(const [path,method] of USAGE_OPENINGS)assert.ok(!isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled:true}),path+' '+method);
  for(const [path,method] of ALWAYS_OPEN)assert.ok(!isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled:true}),path+' '+method);
  assert.equal(playRunActionFromPath('/api/apps/invicta/play/runs/123e4567-e89b-12d3-a456-426614174000/rerun'),'rerun');
  assert.equal(playRunActionFromPath('/api/apps/invicta/play'),null);
  assert.equal(INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH,'/api/apps/invicta/play/push-subscription');
  assert.ok(isPlayActionPath(INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH));
  assert.ok(isPlayActionPath('/api/apps/invicta/play/runs/123e4567-e89b-12d3-a456-426614174000/approve'));
  assert.ok(!isPlayActionPath('/api/apps/invicta/jobs'));
});
test('exact login return denies external URL, credentials, query, withdrawal into web store',()=>{const origin='https://www.elevateforhumanity.org',app='https://app.elevateforhumanity.org';assert.equal(new URL(buildPlaySignInUrl(app,origin,'/store/apps/invicta')).searchParams.get('redirect'),origin+INVICTA_PLAY_PATH);for(const path of [INVICTA_PLAY_PATH,INVICTA_PLAY_PATH+'/delete-account'])assert.ok(isExactPlayPostLoginReturn(new URL(origin+path),origin));for(const u of [origin+'/store/apps/invicta',origin+INVICTA_PLAY_PATH+'?redirect=/store',origin+INVICTA_PLAY_PATH+'#pay','https://evil.example'+INVICTA_PLAY_PATH,'https://a:b@www.elevateforhumanity.org'+INVICTA_PLAY_PATH])assert.ok(!isExactPlayPostLoginReturn(new URL(u),origin));});
test('TWA points to Play manifest and scoped start; Play UI renders no purchase path or steering link',async()=>{const root=new URL('../../',import.meta.url),twa=JSON.parse(await readFile(new URL('apps/marketing/twa-invicta/twa-manifest.json',root),'utf8'));assert.equal(twa.startUrl,INVICTA_PLAY_PATH);assert.equal(twa.packageId,'com.elevateforhumanity.invicta');assert.equal(twa.webManifestUrl,'https://www.elevateforhumanity.org/manifest-invicta-play.json');const files=['PlayConsumptionApp.tsx','PlayAccountActions.tsx','page.tsx','delete-account/page.tsx','privacy/page.tsx'];for(const f of files){const src=await readFile(new URL('apps/marketing/app/apps/invicta/play/'+f,root),'utf8');assert.ok(!/href\s*=\s*["'`]\/?(?:store|checkout|pricing|upgrade)/i.test(src),f);assert.ok(!/fetch\(['"`]\/api\/(?:store|checkout|apps\/invicta\/(?:checkout|start-trial))/.test(src),f);assert.ok(!/InvictaHubApp|InvictaPurchasePanel|StoreCartView/.test(src),f);}const manifest=await readFile(new URL('apps/marketing/app/manifest-invicta-play.json/route.ts',root),'utf8');assert.ok(manifest.includes('start_url:INVICTA_PLAY_PATH,scope:INVICTA_PLAY_PATH'));});

test('Play Billing rides the actions switch: sealed while held, open on approval day, commerce sealed in both states',()=>{
  // Owner rulings (Dec 27, 2026, 06:12 + 06:16 ET): Play Billing is the
  // one sanctioned in-app purchase path, and it ships with the same
  // post-approval version as the other openings — so the guard holds
  // its endpoint while INVICTA_PLAY_ACTIONS is off and opens it when
  // the switch flips. The web-commerce seal never moves.
  assert.equal(INVICTA_PLAY_BILLING_PATH,'/api/apps/invicta/play/billing');
  assert.ok(isPlayBillingPath(INVICTA_PLAY_BILLING_PATH));
  assert.ok(!isPlayBillingPath(INVICTA_PLAY_BILLING_PATH+'/rtdn'));
  assert.ok(!isPlayBillingPath('/api/apps/invicta/checkout'));
  for(const method of ['GET','POST']){
    assert.ok(isPlayCommerceOrPaidMutation(INVICTA_PLAY_BILLING_PATH,method,{playActionsEnabled:false}),method+' held');
    assert.ok(!isPlayCommerceOrPaidMutation(INVICTA_PLAY_BILLING_PATH,method,{playActionsEnabled:true}),method+' open');
    for(const path of ['/api/apps/invicta/checkout','/api/apps/invicta/start-trial','/store/apps/invicta','/api/store/cart-checkout','/api/checkout/session','/api/apps/upgrade'])
      assert.ok(isPlayCommerceOrPaidMutation(path,method,{playActionsEnabled:true}),path+' sealed even when open');
  }
});
