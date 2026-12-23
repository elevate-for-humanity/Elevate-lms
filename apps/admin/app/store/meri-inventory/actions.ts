'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';

export type MovementInput = {
  itemId: string;
  kind: 'in' | 'out' | 'adjust';
  quantity: number;
  unitCostDollars?: string;
  note?: string;
};

export type MovementResult = { ok: true } | { ok: false; error: string };

export async function recordMeriMovement(input: MovementInput): Promise<MovementResult> {
  await requireRole(['admin']);
  const quantity = Math.trunc(Number(input.quantity));
  if (!input.itemId) return { ok: false, error: 'Choose a product first.' };
  if (!['in', 'out', 'adjust'].includes(input.kind)) return { ok: false, error: 'Choose a movement type.' };
  if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, error: 'Quantity must be a positive whole number.' };

  let unitCostCents: number | null = null;
  if (input.unitCostDollars !== undefined && input.unitCostDollars.trim() !== '') {
    const dollars = Number(input.unitCostDollars);
    if (!Number.isFinite(dollars) || dollars < 0) return { ok: false, error: 'Unit cost must be a valid amount.' };
    unitCostCents = Math.round(dollars * 100);
  }

  const supabase = await requireAdminClient();
  const { error } = await supabase.rpc('record_meri_inventory_movement', {
    p_item_id: input.itemId,
    p_kind: input.kind,
    p_quantity: quantity,
    p_unit_cost_cents: unitCostCents,
    p_note: input.note?.trim() ? input.note.trim().slice(0, 500) : null,
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath('/store/meri-inventory');
  return { ok: true };
}
