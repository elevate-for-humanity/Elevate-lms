/** Vendor evidence is server-owned catalogue data, never a browser-supplied claim.
 * A voucher family covering several exams is not an enrollment entitlement.
 * This pure guard performs no ordering, assignment, cancellation or reassignment.
 */
export type VerifiedVoucherProduct = {
  vendorSku: string;
  provider: string;
  productKind: 'exam_only' | 'course' | 'practice_test' | 'bundle' | 'site_license';
  includesRetake: boolean;
  verification: 'verified' | 'unverified';
  evidenceUrl: string;
  deliveryChannel: string;
  country: string;
  supportedExamIds: readonly string[];
};

export function validateVoucherSelection(input: {
  enrollmentVerified: boolean;
  targetExamId: string;
  provider: string;
  deliveryChannel: string;
  country: string;
  product: VerifiedVoucherProduct | null;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.enrollmentVerified || !input.targetExamId) return { ok: false, reason: 'exam_enrollment_unverified' };
  const product = input.product;
  if (!product || product.verification !== 'verified' || !product.vendorSku || !product.evidenceUrl) {
    return { ok: false, reason: 'voucher_product_unverified' };
  }
  // Elizabeth's standing exam-only policy: no automatic bundles/retake add-ons.
  if (product.productKind !== 'exam_only' || product.includesRetake) return { ok: false, reason: 'exam_only_product_required' };
  if (product.provider !== input.provider || product.deliveryChannel !== input.deliveryChannel
    || product.country !== input.country || !product.supportedExamIds.includes(input.targetExamId)) {
    return { ok: false, reason: 'voucher_exam_incompatible' };
  }
  return { ok: true };
}
