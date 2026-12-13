import 'server-only';

import { logger } from '@/lib/logger';

export type StoreUsageEventType = 'access' | 'use' | 'save';

export interface StoreUsageEvent {
  userId?: string | null;
  organizationId?: string | null;
  productKey: string;
  eventType: StoreUsageEventType;
  source: string;
  metadata?: Record<string, unknown>;
}

/**
 * Record one per-user product usage event (access / use / save) in
 * store_product_usage_events. Best-effort by design: usage telemetry must
 * never break the purchase or product flow that emits it, so failures are
 * logged and swallowed. Returns true when the event was recorded.
 */
export async function recordStoreUsageEvent(db: any, event: StoreUsageEvent): Promise<boolean> {
  try {
    const { error } = await db.from('store_product_usage_events').insert({
      user_id: event.userId ?? null,
      organization_id: event.organizationId ?? null,
      product_key: event.productKey,
      event_type: event.eventType,
      source: event.source,
      metadata: event.metadata ?? {},
    });
    if (error) {
      logger.warn('[usage-tracking] usage event was not recorded', {
        productKey: event.productKey,
        eventType: event.eventType,
        error: error.message,
      });
      return false;
    }
    return true;
  } catch (error) {
    logger.warn('[usage-tracking] usage event was not recorded', {
      productKey: event.productKey,
      eventType: event.eventType,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
