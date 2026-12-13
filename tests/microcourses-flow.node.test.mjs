import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Micro Courses navigation + checkout flow integrity (Dec 13, 2026).
//
// Elizabeth Greene directed a visible "Micro Courses" nav link, verified
// prices only, and a working checkout → enrollment → access path. The
// confirmed machinery is the DB microcourse catalog (retail-only public
// RPC, 50% markup rule recorded in lib/microcourses/pricing.ts and
// migration 20261207130000) with QuickBooks invoice checkout and
// billing fulfillment. These tests pin that path and pin the removal of
// the dead Stripe Payment Link enrollment on /microclasses (closed
// Stripe account, no enrollment webhook, self-contradictory pricing).

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

test('main navigation carries a visible top-level Micro Courses link', () => {
  const nav = read('lib/navigation.ts');
  assert.match(nav, /id: 'micro-courses', name: 'Micro Courses', href: '\/microcourses'/);
});

test('the catalog page reads the verified public catalog, retail prices only', () => {
  const page = read('apps/marketing/app/microcourses/page.tsx');
  assert.match(page, /get_public_microcourse_catalog/);
  assert.doesNotMatch(page, /provider_cost/);
});

test('microcourse checkout uses the QuickBooks invoice path and billing fulfillment', () => {
  const route = read('apps/marketing/app/api/microcourses/checkout/route.ts');
  assert.match(route, /createQuickBooksBillingProvider/);
  const success = read('apps/marketing/app/microcourses/success/page.tsx');
  assert.doesNotMatch(success, /Stripe/);
});

test('the recorded 50% microcourse markup rule is intact', () => {
  const pricing = read('lib/microcourses/pricing.ts');
  assert.match(pricing, /MICROCOURSE_MARKUP_BPS = 5000/);
});

test('/microclasses no longer sells through dead Stripe payment links or unverified prices', () => {
  const page = read('apps/marketing/app/microclasses/page.tsx');
  assert.doesNotMatch(page, /paymentLink/);
  assert.doesNotMatch(page, /buy\.stripe\.com/);
  assert.doesNotMatch(page, /Enroll Now — \$/);
  assert.match(page, /Apply to Enroll/);
});
