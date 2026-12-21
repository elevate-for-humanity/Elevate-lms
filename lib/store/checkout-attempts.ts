import 'server-only';

import { randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';

export type CheckoutAttemptStatus = 'started' | 'invoice_created' | 'payment_pending' | 'blocked' | 'failed';

export interface CheckoutAttemptStart {
  surface: string;
  userId?: string | null;
  organizationId?: string | null;
  selection?: Record<string, unknown>;
}

/**
 * Record the start of a checkout attempt so a click that never reaches an
 * invoice still leaves an observable trace. Best-effort by design: attempt
 * tracking must never break checkout itself, so every failure is logged
 * and swallowed. Returns the attempt id (or null when recording failed).
 */
export async function recordCheckoutAttemptStart(
  db: any,
  input: CheckoutAttemptStart,
): Promise<string | null> {
  try {
    const checkoutAttemptId = randomUUID();
    const { data, error } = await db
      .from('store_checkout_attempts')
      .insert({
        checkout_attempt_id: checkoutAttemptId,
        surface: input.surface,
        user_id: input.userId ?? null,
        organization_id: input.organizationId ?? null,
        selection: input.selection ?? {},
        status: 'started',
      })
      .select('id')
      .maybeSingle();
    if (error || !data?.id) {
      logger.warn('[checkout-attempts] attempt start was not recorded', {
        surface: input.surface,
        error: error?.message,
      });
      return null;
    }
    return data.id as string;
  } catch (error) {
    logger.warn('[checkout-attempts] attempt start was not recorded', {
      surface: input.surface,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Record the provider session or terminal outcome of a checkout attempt. */
export async function recordCheckoutAttemptOutcome(
  db: any,
  attemptRowId: string | null,
  status: Exclude<CheckoutAttemptStatus, 'started'>,
  details?: { failureReason?: string | null; providerInvoiceId?: string | null; providerSessionId?: string | null; organizationId?: string | null },
): Promise<void> {
  if (!attemptRowId) return;
  try {
    const { error } = await db
      .from('store_checkout_attempts')
      .update({
        status,
        failure_reason: details?.failureReason ?? null,
        provider_invoice_id: details?.providerInvoiceId ?? null,
        provider_session_id: details?.providerSessionId ?? null,
        ...(details?.organizationId ? { organization_id: details.organizationId } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', attemptRowId);
    if (error) {
      logger.warn('[checkout-attempts] attempt outcome was not recorded', {
        attemptRowId,
        status,
        error: error.message,
      });
    }
  } catch (error) {
    logger.warn('[checkout-attempts] attempt outcome was not recorded', {
      attemptRowId,
      status,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
