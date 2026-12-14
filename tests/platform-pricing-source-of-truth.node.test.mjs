import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Platform pricing single source of truth (Dec 13, 2026).
//
// The canonical pricing table is lib/store/platform-pricing.ts. On Dec 13,
// 2026 the live store displayed prices that matched neither this table nor
// the morning's verified walk (Business $79 vs canonical $59, Professional
// $199 vs $99, PARIS add-on $49 vs $19, and twelve more) — price drift with
// no single source of truth. Elizabeth Greene's rule: prices are CORRECTED
// to the canonical table, never removed, and every correction is recorded
// in the table's visible change log (PRICE_CHANGE_LOG) under a pricing
// version (PRICING_VERSION). These pins fail if any rendering or checkout
// source disagrees with the canonical table, if a second definition of the
// plan/add-on prices appears, if the database seed values drift from the
// table, or if a correction is missing its change-log entry.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

const pricing = read('lib/store/platform-pricing.ts');

function planPrice(id, field) {
  const match = pricing.match(new RegExp(`${id}: \\{[\\s\\S]*?${field}: (\\d+)`));
  assert.ok(match, `canonical price for plan ${id} (${field}) not found`);
  return Number(match[1]);
}

function addOnPrice(slug) {
  const match = pricing.match(new RegExp(`slug: '${slug}',[\\s\\S]*?priceMonthly: (\\d+)`));
  assert.ok(match, `canonical price for add-on ${slug} not found`);
  return Number(match[1]);
}

const CANONICAL_PLANS = {
  solo: [29, 290],
  business: [59, 590],
  professional: [99, 990],
};

const CANONICAL_ADDONS = {
  'ai-addon': 19,
  'paris-assistant': 19,
  'ellie-assistant': 19,
  'lizzy-assistant': 29,
  'zora-assistant': 29,
  'ai-team': 79,
  'ai-voice': 15,
  'text-messaging': 15,
  'online-courses-lms': 29,
  'community-hub': 39,
  'course-builder': 29,
  'ai-course-factory': 49,
  'student-management': 49,
  'workforce-development': 99,
  'apprenticeship-management': 99,
  'employer-portal': 49,
  'credential-testing-center': 49,
  'white-label-mobile': 199,
  'additional-user': 10,
  'additional-location': 25,
  'additional-storage': 10,
};

test('the canonical table carries the verified plan prices', () => {
  for (const [id, [monthly, annual]] of Object.entries(CANONICAL_PLANS)) {
    assert.equal(planPrice(id, 'priceMonthly'), monthly, `${id} monthly price drifted`);
    assert.equal(planPrice(id, 'priceAnnual'), annual, `${id} annual price drifted`);
  }
});

test('the canonical table carries the verified add-on prices', () => {
  for (const [slug, monthly] of Object.entries(CANONICAL_ADDONS)) {
    assert.equal(addOnPrice(slug), monthly, `${slug} monthly price drifted`);
  }
});

test('plan and add-on prices are defined in exactly one place', () => {
  const storeTables = [];
  const programTables = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry)) {
        const text = readFileSync(full, 'utf8');
        if (/export const (BASE_PLANS|ADD_ON_MARKETPLACE)\b/.test(text)) {
          storeTables.push(full.slice(repoRoot.length));
        }
        if (/export const PROGRAM_PRICING\b/.test(text)) {
          programTables.push(full.slice(repoRoot.length));
        }
      }
    }
  };
  for (const dir of ['apps', 'lib', 'components']) walk(join(repoRoot, dir));
  assert.deepEqual(
    storeTables,
    ['lib/store/platform-pricing.ts'],
    'BASE_PLANS / ADD_ON_MARKETPLACE may only be defined in the canonical store pricing module',
  );
  assert.deepEqual(
    programTables,
    ['lib/programs/program-pricing.ts'],
    'the program pricing table may only be defined in lib/programs/program-pricing.ts',
  );
});

test('plans page, demos, and checkout all read the canonical table', () => {
  const consumers = [
    'apps/marketing/app/store/plans/PlansPageClient.tsx',
    'components/store/PlatformBasePlansSection.tsx',
    'components/store/AddOnMarketplaceSection.tsx',
    'components/store/UnifiedSalesMarketplace.tsx',
    'lib/store/commerce-catalog.ts',
    'apps/marketing/app/store/demo/plan/[plan]/page.tsx',
    'apps/marketing/app/store/demo/capability/[key]/page.tsx',
  ];
  for (const rel of consumers) {
    assert.match(
      read(rel),
      /from '@\/lib\/store\/platform-pricing'/,
      `${rel} must import pricing from the canonical table`,
    );
  }
  const checkout = read('apps/marketing/app/api/store/platform-checkout/route.ts');
  assert.match(checkout, /const \{ baseCents, lines, totalCents \} = platformQuote\(plan, addons, interval\)/);
  const calculator = read('lib/store/platform-pricing.ts').split('export function platformQuote(')[1].split('\n}')[0];
  assert.match(calculator, /const baseCents = priceCents\(plan, interval\)/);
  assert.match(calculator, /unitAmountCents: addonPriceCents\(addon, interval\)/);
  assert.match(calculator, /lines\.reduce\(\(sum, line\) => sum \+ line\.unitAmountCents, baseCents\)/);
  assert.match(checkout, /unitAmountCents: baseCents/);
});

test('the database seed values agree with the canonical table', () => {
  const seed = read('supabase/migrations/20260702000017_saas_subscription_foundation.sql');
  for (const [id, [monthly, annual]] of Object.entries(CANONICAL_PLANS)) {
    const name = id[0].toUpperCase() + id.slice(1);
    assert.match(
      seed,
      new RegExp(`'${id}',\\s*'${name}',\\s*${monthly},\\s*${annual},`),
      `subscription_plans seed for ${id} disagrees with the canonical table`,
    );
  }
  // DB catalog codes that mirror marketplace add-ons (code → canonical slug).
  const dbCodes = {
    sms: 'text-messaging',
    lms: 'online-courses-lms',
    'student-management': 'student-management',
    'workforce-development': 'workforce-development',
    'apprenticeship-management': 'apprenticeship-management',
    'employer-portal': 'employer-portal',
    'testing-center': 'credential-testing-center',
    'additional-user': 'additional-user',
    'additional-location': 'additional-location',
    'additional-storage': 'additional-storage',
  };
  for (const [code, slug] of Object.entries(dbCodes)) {
    assert.match(
      seed,
      new RegExp(`\\('${code}', '[^']+', ${CANONICAL_ADDONS[slug]},`),
      `saas_addon_catalog seed for ${code} disagrees with the canonical ${slug} price`,
    );
  }
});

// Prices observed live on Dec 13, 2026 that disagreed with the canonical
// table (desktop verification pass + integrity sweep §S1). Each correction
// back to canonical must carry a change-log entry: old value, new value,
// source of truth, effective date.
const DRIFT_CORRECTIONS = {
  business: [79, 59],
  professional: [199, 99],
  'paris-assistant': [49, 19],
  'ellie-assistant': [39, 19],
  'lizzy-assistant': [39, 29],
  'zora-assistant': [39, 29],
  'ai-addon': [29, 19],
  'ai-voice': [39, 15],
  'text-messaging': [19, 15],
  'student-management': [99, 49],
  'workforce-development': [149, 99],
  'apprenticeship-management': [149, 99],
  'employer-portal': [99, 49],
  'credential-testing-center': [99, 49],
  'additional-location': [29, 25],
};

test('pricing is version-controlled and every correction is in the visible change log', () => {
  assert.match(pricing, /export const PRICING_VERSION = '/, 'canonical table must carry a pricing version');
  assert.match(pricing, /export const PRICE_CHANGE_LOG/, 'canonical table must carry the price change log');
  for (const [item, [oldValue, newValue]] of Object.entries(DRIFT_CORRECTIONS)) {
    assert.match(
      pricing,
      new RegExp(`item: '${item}', field: 'priceMonthly', oldValue: ${oldValue}, newValue: ${newValue}, effectiveDate: '2026-12-13', source: '[^']+'`),
      `change log must record the ${item} correction ${oldValue} -> ${newValue} with its source`,
    );
  }
  const plansClient = read('apps/marketing/app/store/plans/PlansPageClient.tsx');
  assert.match(plansClient, /PRICE_CHANGE_LOG/, 'plans page must render the price change log');
  assert.match(plansClient, /PRICING_VERSION/, 'plans page must show the pricing version');
});

test('both automotive programs are in the canonical program pricing table', () => {
  const programPricing = read('lib/programs/program-pricing.ts');
  const diesel = programPricing.match(/'diesel-mechanic': \{[\s\S]*?fullPrice: (\d+|null)/);
  assert.ok(diesel, 'diesel-mechanic entry missing from the program pricing table');
  assert.equal(diesel[1], '5500', 'diesel-mechanic tuition must be the canonical $5,500');
  const automotive = programPricing.match(/'automotive-technician': \{[\s\S]*?fullPrice: (\d+|null)/);
  assert.ok(automotive, 'automotive-technician entry missing from the program pricing table');
  assert.equal(
    automotive[1],
    'null',
    'automotive-technician has no evidenced price in any record — the entry must carry no invented price',
  );
  // The additions themselves are pricing changes and must be in the log.
  assert.match(
    pricing,
    /item: 'diesel-mechanic', field: 'fullPrice', oldValue: 4500, newValue: 5500, effectiveDate: '2026-12-13', source: '[^']+'/,
    'change log must record the Diesel Mechanic tuition correction',
  );
  assert.match(
    pricing,
    /item: 'automotive-technician', field: 'fullPrice', oldValue: 9500, newValue: null, effectiveDate: '2026-12-13', source: '[^']+'/,
    'change log must record the removal of the unevidenced Automotive Technician price from the canonical table',
  );
});
