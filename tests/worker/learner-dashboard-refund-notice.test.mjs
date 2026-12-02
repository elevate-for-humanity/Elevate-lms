import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
for (const path of ["apps/lms/app/apprentice/page.tsx","apps/lms/app/lms/(app)/dashboard/page.tsx"]) {
  test('Dashboard excludes standalone refund notice: ' + path, () => {
    assert.doesNotMatch(read(path), /TuitionRefundPolicyNotice/);
    assert.match(read(path), /MandatoryBillingSetup/);
  });
}
test('Refund disclosures remain available outside dashboard', () => {
  assert.match(read('components/apprenticeship/TuitionRefundPolicyNotice.tsx'), /refund-policy/);
  assert.match(read('apps/marketing/app/refund-policy/page.tsx'), /Refund Policy/);
  assert.match(read('apps/lms/app/apprentice/policies/payments/page.tsx'), /NonRefundableDepositNotice/);
});
