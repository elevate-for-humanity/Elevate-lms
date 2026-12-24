import type { SupabaseClient } from '@supabase/supabase-js';

export function examSelectionIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return null;
  const ids = value.filter((id): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  return ids.length === value.length && new Set(ids.map(id => id.toLowerCase())).size === ids.length ? ids : null;
}

/** Exact enrollment and product checks run again atomically at invoice reservation. */
export async function verifyExamCheckout(db: SupabaseClient, selectionIdsValue: unknown, payerId: string) {
  const ids = examSelectionIds(selectionIdsValue);
  if (!ids) throw new Error('Every participant needs their own verified exam approval.');
  const result = await db.rpc('validate_exam_checkout', { p_ids: ids, p_payer_id: payerId });
  const value = result.data;
  if (result.error || !value || !Number.isSafeInteger(Number(value.total_cents)) || Number(value.total_cents) <= 0
    || !Number.isSafeInteger(Number(value.amount_cents)) || Number(value.amount_cents) <= 0
    || !Number.isSafeInteger(Number(value.participant_count)) || Number(value.participant_count) !== ids.length
    || Number(value.amount_cents) * ids.length !== Number(value.total_cents)
    || typeof value.provider !== 'string' || !value.provider || typeof value.exam_name !== 'string' || !value.exam_name
    || !examSelectionIds(value.selection_ids) || value.selection_ids.length !== ids.length
    || value.selection_ids.some((id: string, index: number) => id.toLowerCase() !== ids[index]?.toLowerCase())) {
    throw new Error('The exam, enrollment, or voucher product could not be verified. Ask the testing team to review your selection.');
  }
  return { ...value, amount_cents: Number(value.amount_cents), total_cents: Number(value.total_cents), participant_count: Number(value.participant_count) } as {
    provider: string; exam_name: string; exam_code: string; amount_cents: number;
    total_cents: number; participant_count: number; selection_ids: string[];
  };
}
