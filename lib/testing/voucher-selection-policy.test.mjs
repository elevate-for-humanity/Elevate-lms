import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVoucherSelection } from './voucher-selection-policy.ts';
const product = Object.freeze({ vendorSku: 'fixture-not-an-orderable-sku', provider: 'certiport', productKind: 'exam_only',
  includesRetake: false, verification: 'verified', evidenceUrl: 'https://example.invalid/issuer-evidence',
  deliveryChannel: 'CATC', country: 'US', supportedExamIds: Object.freeze(['ICBP', 'QBOCU']) });
const input = { enrollmentVerified: true, targetExamId: 'ICBP', provider: 'certiport', deliveryChannel: 'CATC', country: 'US', product };
test('verified exam-only product and enrollment must independently match', () => {
  assert.equal(validateVoucherSelection(input).ok, true);
  assert.equal(validateVoucherSelection({ ...input, enrollmentVerified: false }).ok, false);
  assert.equal(validateVoucherSelection({ ...input, targetExamId: 'ESB' }).ok, false);
});
for (const field of ['provider', 'deliveryChannel', 'country']) {
  test(`rejects voucher ${field} mismatch`, () => assert.equal(validateVoucherSelection({ ...input, [field]: 'other' }).ok, false));
}
for (const kind of ['course', 'practice_test', 'bundle', 'site_license']) {
  test(`rejects ${kind} substitution`, () => assert.equal(validateVoucherSelection({ ...input, product: { ...product, productKind: kind } }).ok, false));
}
test('rejects unverified SKUs and unrequested retake products without mutating assignments', () => {
  for (const patch of [{ verification: 'unverified' }, { vendorSku: '' }, { evidenceUrl: '' }, { includesRetake: true }]) {
    assert.equal(validateVoucherSelection({ ...input, product: { ...product, ...patch } }).ok, false);
  }
  assert.equal(validateVoucherSelection({ ...input, product: null }).ok, false);
  assert.deepEqual(product.supportedExamIds, ['ICBP', 'QBOCU']);
});
