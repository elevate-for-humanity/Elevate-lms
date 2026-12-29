import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

type PaidInferenceContext = { requestId: string };

const paidInferenceContext = new AsyncLocalStorage<PaidInferenceContext>();

export function runWithPaidInferenceContext<T>(requestId: string, operation: () => Promise<T>) {
  return paidInferenceContext.run({ requestId }, operation);
}

export function hasPaidInferenceContext(): boolean {
  return Boolean(paidInferenceContext.getStore()?.requestId);
}

/**
 * Run `operation` inside a paid-inference context when the caller
 * does not already carry one. Server-side platform capabilities
 * whose own metering lives elsewhere (Invicta media credits, a
 * Studio job's credit reservation, a course build's own ledger)
 * call the image providers directly; the provider's credential
 * gate requires a context to exist, and the component invoking
 * the capability supplies its own id here — the Dec 28, 2026
 * setup defect was that NO caller supplied one, so every image
 * creation failed with PAID_INFERENCE_AUTHORIZATION_REQUIRED
 * even though the provider credential was configured.
 */
export function ensurePaidInferenceContext<T>(requestId: string, operation: () => Promise<T>): Promise<T> {
  if (hasPaidInferenceContext()) return operation();
  return runWithPaidInferenceContext(requestId, operation);
}

export function requirePaidInferenceContext(operation: string): string {
  const context = paidInferenceContext.getStore();
  if (!context?.requestId) {
    throw new Error(`PAID_INFERENCE_AUTHORIZATION_REQUIRED:${operation}`);
  }
  return context.requestId;
}
