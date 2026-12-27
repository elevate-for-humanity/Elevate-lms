// @vitest-environment node
import {test} from 'vitest';import assert from 'node:assert/strict';
import {
  INVICTA_PLAY_BILLING_PRODUCTS,
  playBillingProductById,
  playBillingProductForPlan,
  interpretGoogleSubscription,
  type GoogleSubscriptionResource,
} from '@/lib/invicta/play-billing';

test('Play Billing catalog maps the three console products to the ruled plans and prices',()=>{
  assert.equal(INVICTA_PLAY_BILLING_PRODUCTS.length,3);
  assert.deepEqual(
    INVICTA_PLAY_BILLING_PRODUCTS.map(p=>[p.playProductId,p.planSlug,p.priceCents]),
    [
      ['invicta_personal_monthly','invicta-personal',2000],
      ['invicta_pro_monthly','invicta-pro',6000],
      ['invicta_business_monthly','invicta-business',12000],
    ],
  );
  for(const p of INVICTA_PLAY_BILLING_PRODUCTS){
    assert.equal(playBillingProductById(p.playProductId),p);
    assert.equal(playBillingProductForPlan(p.planSlug),p);
  }
  assert.equal(playBillingProductById('invicta_gold_monthly'),null);
  assert.equal(playBillingProductForPlan('invicta-gold'),null);
});

function resource(overrides:Partial<GoogleSubscriptionResource>={}):GoogleSubscriptionResource{
  return {
    subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',
    latestOrderId:'GPA.1234-5678-9012-34567',
    startTime:'2026-12-27T00:00:00Z',
    acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems:[{productId:'invicta_pro_monthly',expiryTime:'2027-01-27T00:00:00Z',autoRenewingPlan:{autoRenewEnabled:true}}],
    ...overrides,
  };
}

test('an active Google subscription for the claimed product is grantable',()=>{
  const read=interpretGoogleSubscription(resource(),'invicta_pro_monthly');
  assert.equal(read.grantable,true);
  assert.equal(read.latestOrderId,'GPA.1234-5678-9012-34567');
  assert.equal(read.expiryTime,'2027-01-27T00:00:00Z');
  assert.equal(read.cancelAtPeriodEnd,false);
  assert.equal(read.acknowledgementPending,false);
});

test('grace period still entitles; hold, pause, expiry and unknown states grant nothing',()=>{
  assert.equal(interpretGoogleSubscription(resource({subscriptionState:'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'}),'invicta_pro_monthly').grantable,true);
  for(const state of ['SUBSCRIPTION_STATE_ON_HOLD','SUBSCRIPTION_STATE_PAUSED','SUBSCRIPTION_STATE_EXPIRED','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_UNSPECIFIED']){
    assert.equal(interpretGoogleSubscription(resource({subscriptionState:state}),'invicta_pro_monthly').grantable,false,state);
  }
  assert.equal(interpretGoogleSubscription(null,'invicta_pro_monthly').grantable,false);
  assert.equal(interpretGoogleSubscription(undefined,'invicta_pro_monthly').grantable,false);
  assert.equal(interpretGoogleSubscription({},'invicta_pro_monthly').grantable,false);
});

test('a resource for a different product never grants the claimed product',()=>{
  const read=interpretGoogleSubscription(resource({lineItems:[{productId:'invicta_personal_monthly',expiryTime:'2027-01-27T00:00:00Z'}]}),'invicta_business_monthly');
  assert.equal(read.grantable,false);
  assert.equal(read.productId,'invicta_personal_monthly');
});

test('a cancelled-but-paid period stays grantable to its expiry and is flagged, never cut early',()=>{
  const read=interpretGoogleSubscription(resource({userCancellationTimeMillis:'1760000000000'}),'invicta_pro_monthly');
  assert.equal(read.grantable,true);
  assert.equal(read.cancelAtPeriodEnd,true);
});

test('a pending acknowledgement is surfaced so the server acknowledges before granting',()=>{
  const read=interpretGoogleSubscription(resource({acknowledgementState:'ACKNOWLEDGEMENT_STATE_PENDING'}),'invicta_pro_monthly');
  assert.equal(read.grantable,true);
  assert.equal(read.acknowledgementPending,true);
});
