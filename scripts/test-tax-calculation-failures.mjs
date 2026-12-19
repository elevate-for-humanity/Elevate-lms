import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { compileTaxRoute, loadTaxRoute } from './tax-route-test-harness.mjs';
import assert from 'node:assert/strict';

// Exercise the route's HTTP contract with database failures at each boundary.
const path =
  process.argv[2] ||
  (existsSync('apps/marketing/app/api/tax/returns/calculate/route.ts')
    ? 'apps/marketing/app/api/tax/returns/calculate/route.ts'
    : 'app/api/tax/returns/calculate/route.ts');
const source = compileTaxRoute(path);
const jsonResponse = (body, options) => ({ body, status: options?.status || 200, headers: options?.headers });
// Load the real private-response wrapper so the release check verifies its
// privacy headers as well as the route's database-failure behavior.
const taxJson = loadTaxRoute(compileTaxRoute('lib/tax-software/server/response.ts'), {
  'next/server': { NextResponse: { json: jsonResponse } },
}, 'taxJson');
// Load the real tracker merge so the route's return_json update is exercised,
// not a stub that could drift from the workspace contract.
const withTrackerState = loadTaxRoute(
  compileTaxRoute('lib/tax-software/workspace.ts'),
  {},
  'withTrackerState',
);
async function invoke(fault, malformed = false) {
  const writes = [];
  const filters = [];
  const savedCalculations = [];
  const sessionStatus = fault === 'anonymous' || fault === 'verification_unavailable'
    ? fault
    : 'authenticated';
  const db = {
    from(table) {
      let operation = 'read';
      const query = {
        select() {
          return query;
        },
        eq(key, value) {
          filters.push([table, operation, key, value]);
          return query;
        },
        insert(value) {
          if (table === 'tax_calculations') savedCalculations.push(value);
          operation = 'insert';
          writes.push(table);
          return query;
        },
        update() {
          operation = 'update';
          writes.push(table);
          return query;
        },
        maybeSingle() {
          return query;
        },
        then(resolve, reject) {
          const error =
            fault === table || fault === `${table}:${operation}`
              ? { message: 'database failure' }
              : null;
          const data =
            table === 'tax_returns'
              ? {
                  id: 'return-1',
                  tax_year: 2026,
                  updated_at: '2026-10-27T12:00:00.000Z',
                  filing_status: fault === 'status' ? 'invalid' : 'single',
                  return_json: {
                    interview: {
                      answers: fault === 'unsupported-interview' ? { hasCapitalGains: true } : {},
                    },
                  },
                }
              : table === 'tax_itemized_deductions'
                ? null
                : table === 'tax_w2_income' && fault === 'malformed-income'
                  ? [{ wages: 'NaN', federal_withholding: 0 }]
                  : table === 'tax_1099_income' && fault === '1099-nec'
                    ? [{ form_type: 'NEC', amount: 2000, federal_withholding: 0 }]
                    : table === 'tax_1099_income' && fault === 'dividends'
                      ? [{ form_type: 'DIV', amount: 2000, federal_withholding: 0 }]
                      : table === 'tax_schedule_c' && fault === 'business-income'
                        ? [{ net_profit: 1000 }]
                        : [];
          return Promise.resolve({
            data: fault === 'missing-update' && operation === 'update' ? null : data,
            error,
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const handler = loadTaxRoute(source, {
    'node:crypto': { createHash },
    '@/lib/tax-software/server/response': { taxJson },
    '@/lib/tax-software/security/return-digest': {
      taxReturnSourceDigest: (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex'),
    },
    'next/server': {
      NextResponse: { json: jsonResponse },
    },
    '@/lib/supabase/server': { createClient: async () => db },
    '@/lib/auth/resolve-session': {
      getVerifiedUser: async () => ({
        status: sessionStatus,
        user: sessionStatus === 'authenticated' ? { id: 'owner' } : null,
        error: sessionStatus === 'verification_unavailable' ? new Error('Auth provider unavailable') : null,
        refreshed: false,
      }),
    },
    '@/lib/api/withRateLimit': { applyRateLimit: async () => null },
    '@/lib/tax-software/calculation/input-schema': {
      federalInputSchema: { safeParse: (value) => ({ success: true, data: value }) },
    },
    '@/lib/tax-software/calculation/financial-inputs': {
      prepareStoredFederalReturn2026: () => ({
        calculation: {
          totalIncome: 0,
          adjustedGrossIncome: 0,
          taxableIncome: 0,
          incomeTax: 0,
          totalTax: 0,
          federalWithholding: fault === 'extra-withholding' ? 500 : 0,
          totalPayments: 0,
          refundAmount: 0,
          amountOwed: 0,
        },
      }),
    },
    '@/lib/tax-software/workspace': { withTrackerState },
    '@/lib/tax-software/calculation/federal-1040-2026': {},
    '@/lib/tax-software/calculation/ty2026-base-1040': {
      STANDARD_DEDUCTION_2026: { single: 16100 },
      calculateBase1040_2026: () => ({
        totalIncome: 0,
        adjustedGrossIncome: 0,
        taxableIncome: 0,
        incomeTax: 0,
        totalTax: 0,
        totalPayments: 0,
        refundAmount: 0,
        amountOwed: 0,
      }),
    },
  });
  const response = await handler({
    json: async () => {
      if (malformed) throw Error('invalid JSON');
      return { returnId: 'return-1' };
    },
  });
  return { response, writes, savedCalculations, filters };
}
const cases = [
  ['malformed JSON', null, true, 400],
  ['anonymous request', 'anonymous', false, 401],
  ['session verification unavailable', 'verification_unavailable', false, 503],
  ['malformed stored income', 'malformed-income', false, 422],
  ['1099 business income remains available', '1099-nec', false, 200],
  ['business profit remains available as an estimate', 'business-income', false, 200],
  ['dividend income remains available as an estimate', 'dividends', false, 200],
  ['interview answers do not block preparation', 'unsupported-interview', false, 200],
  ['unsupported filing status', 'status', false, 400],
  ['return read failed', 'tax_returns:read', false, 500],
  ['W-2 read failed', 'tax_w2_income', false, 500],
  ['1099 read failed', 'tax_1099_income', false, 500],
  ['business read failed', 'tax_schedule_c', false, 500],
  ['deductions read failed', 'tax_itemized_deductions', false, 500],
  ['calculation save failed', 'tax_calculations', false, 500],
  ['return save failed', 'tax_returns:update', false, 500],
  ['concurrent return edit rejects stale calculation', 'missing-update', false, 409],
  ['successful persistence', null, false, 200],
  ['additional federal withholding persists', 'extra-withholding', false, 200],
];
let failures = 0;
for (const [name, fault, malformed, status] of cases) {
  try {
    const { response, writes, savedCalculations, filters } = await invoke(fault, malformed);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('Vary'), 'Cookie');
    if (fault === 'verification_unavailable') {
      assert.equal(response.body.error, 'AUTH_PROVIDER_UNAVAILABLE');
      assert.equal(response.headers.get('Retry-After'), '30');
      assert.deepEqual(filters, []);
      assert.deepEqual(writes, []);
    }
    if (status === 200 || status === 409)
      assert.ok(filters.some(([table, operation, key, value]) =>
        table === 'tax_returns' && operation === 'update' && key === 'updated_at' && value === '2026-10-27T12:00:00.000Z'));
    if (status === 409) assert.match(response.body.error, /return changed/i);
    assert.equal(response.body.success === true, status === 200);
    if (status === 400 || name.includes('read failed')) assert.equal(writes.length, 0);
    if (fault === 'extra-withholding') assert.equal(savedCalculations[0].federal_withholding, 500);
    console.log(`PASS ${name}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
if (failures) process.exitCode = 1;
