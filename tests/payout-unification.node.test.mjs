import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

// Payout unification pins (Dec 13, 2026).
//
// Elizabeth Greene's directive: ONE canonical enrollment checkout, ONE price
// table, and ONE reconciliation path, so every deposit, invoice, and
// disbursement is the same everywhere it appears. These pins fail if:
//  - a second literal copy of the host-shop tier money table reappears in
//    either of its two former homes (the QuickBooks checkout route or the
//    subscription lifecycle module);
//  - the partner-certification fulfillment type loses its case in the single
//    reconciliation dispatcher, or the legacy partner handler grows its own
//    copy of the activation write again;
//  - the public pricing display route resumes surfacing Stripe payment links
//    from the legacy program_pricing table (the Stripe account is closed;
//    the canonical checkout is the QuickBooks invoice flow).

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

function evalModule(rel, exportNames) {
  const source = read(rel);
  const executable = stripTypeScriptTypes(
    source.replace(/^import .*;\n/gm, '').replace(/^import .*$/gm, ''),
  ).replace(/^export /gm, '');
  return new Function(`${executable}\nreturn { ${exportNames.join(', ')} };`)();
}

// ---------------------------------------------------------------- host-shop

test('host-shop tiers are single-sourced with the canonical values', () => {
  const tiers = evalModule('lib/billing/host-shop-tiers.ts', [
    'HOST_SHOP_TIER_AMOUNTS',
    'HOST_SHOP_TIER_LABELS',
    'isHostShopTier',
  ]);
  assert.deepEqual(tiers.HOST_SHOP_TIER_AMOUNTS, {
    bronze: 14900,
    silver: 29900,
    gold: 49900,
    platinum: 99900,
  });
  assert.equal(tiers.HOST_SHOP_TIER_LABELS.gold, 'Gold Business Accelerator');
  assert.equal(tiers.isHostShopTier('silver'), true);
  assert.equal(tiers.isHostShopTier('diamond'), false);
  assert.equal(tiers.isHostShopTier(undefined), false);
});

test('host-shop checkout route and lifecycle module carry no literal tier table', () => {
  const route = read('apps/marketing/app/api/host-shop/subscription/checkout/route.ts');
  assert.match(route, /from '@\/lib\/billing\/host-shop-tiers'/);
  assert.doesNotMatch(route, /14900|29900|49900|99900/);

  const lifecycle = read('lib/platform/orchestration/host-shop-subscription.ts');
  assert.match(lifecycle, /from '@\/lib\/billing\/host-shop-tiers'/);
  assert.doesNotMatch(lifecycle, /14900|29900|49900|99900/);
});

// ------------------------------------------------- partner-cert fulfillment

function fakeDb(enrollmentRow) {
  const updates = [];
  return {
    updates,
    from(table) {
      assert.equal(table, 'partner_lms_enrollments');
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: enrollmentRow, error: null };
                },
              };
            },
          };
        },
        update(values) {
          updates.push(values);
          return {
            async eq() {
              return { error: null };
            },
          };
        },
      };
    },
  };
}

test('partner enrollment activation writes the canonical paid state once', async () => {
  const { activatePartnerLmsEnrollment } = evalModule(
    'lib/partner-workflows/activate-partner-enrollment.ts',
    ['activatePartnerLmsEnrollment'],
  );
  const db = fakeDb({ id: 'enr-1', provider_id: 'prov-1', student_id: 'stu-1' });
  const result = await activatePartnerLmsEnrollment(db, 'enr-1');
  assert.deepEqual(result, { providerId: 'prov-1', studentId: 'stu-1' });
  assert.equal(db.updates.length, 1);
  assert.equal(db.updates[0].status, 'active');
  assert.equal(db.updates[0].payment_status, 'paid');
  assert.equal(typeof db.updates[0].payment_completed_at, 'string');

  await assert.rejects(() => activatePartnerLmsEnrollment(db, ''), /id is required/);
  const missing = fakeDb(null);
  await assert.rejects(
    () => activatePartnerLmsEnrollment(missing, 'enr-x'),
    /was not found/,
  );
});

test('the single reconciliation dispatcher fulfills partner certification enrollments', () => {
  const fulfillment = read('lib/billing/fulfillment.ts');
  assert.match(
    fulfillment,
    /job\.fulfillment_type === 'partner_certification_enrollment'/,
  );
  assert.match(fulfillment, /activatePartnerLmsEnrollment/);
});

test('the legacy partner success handler delegates to the shared activation', () => {
  const payments = read('lib/partner-workflows/payments.ts');
  const start = payments.indexOf('export async function handlePaymentSuccess');
  const end = payments.indexOf('export async function handlePaymentFailure');
  assert.ok(start >= 0 && end > start, 'handlePaymentSuccess not found');
  const body = payments.slice(start, end);
  assert.match(body, /activatePartnerLmsEnrollment\(db, enrollment\.id\)/);
  assert.doesNotMatch(body, /payment_status: 'paid'/);
});

// ------------------------------------------------------------ pricing route

test('public pricing route never surfaces a Stripe payment link', () => {
  const route = read('apps/marketing/app/api/programs/pricing/route.ts');
  assert.doesNotMatch(route, /data\.stripe_(deposit|full)_url/);
  assert.doesNotMatch(route, /matchingLegacy\?\.stripe_(deposit|full)_url/);
  for (const field of ['stripe_deposit_url', 'stripe_full_url']) {
    const total = (route.match(new RegExp(`${field}:`, 'g')) || []).length;
    const nulled = (route.match(new RegExp(`${field}: null`, 'g')) || []).length;
    assert.ok(total > 0, `${field} missing from the response contract`);
    assert.equal(total, nulled, `${field} is surfaced with a non-null value`);
  }
  const selectMatch = route.match(/\.from\('program_pricing'\)[\s\S]*?\.select\(/);
  assert.ok(selectMatch, 'program_pricing query not found');
  const selectBlock = route.slice(selectMatch.index, selectMatch.index + 400);
  assert.doesNotMatch(selectBlock, /stripe_deposit_url|stripe_full_url/);
});
