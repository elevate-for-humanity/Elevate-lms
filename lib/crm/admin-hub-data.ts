import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertAdminDataAvailable } from '@/lib/admin/authorized-data-client';

const PAGE_SIZE = 500;

/** Same email-normalized identity used by the CRM/marketing contact directory. */
export async function getCrmContactCount(db: SupabaseClient): Promise<number> {
  const identities = new Set<string>();
  for (const table of ['crm_contacts', 'marketing_contacts'] as const) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const result = await db.from(table).select('id,email').order('id').range(offset, offset + PAGE_SIZE - 1);
      assertAdminDataAvailable([result], 'CRM contact count');
      if (!Array.isArray(result.data)) throw new Error('CRM contact count is unavailable');
      for (const row of result.data) identities.add(row.email?.trim().toLowerCase() || row.id);
      if (result.data.length < PAGE_SIZE) break;
    }
  }
  return identities.size;
}

/** Deals use crm_deals.value in dollars, matching the canonical CRM API/list. */
export async function getCrmOpenDeals(db: SupabaseClient) {
  const deals: Array<{ id: string; title: string; value: number | string | null; stage: string; expected_close_date: string | null }> = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await db.from('crm_deals')
      .select('id,title,value,stage,expected_close_date')
      .not('stage', 'in', '("Closed Won","Closed Lost",closed_won,closed_lost)')
      .order('id')
      .range(offset, offset + PAGE_SIZE - 1);
    assertAdminDataAvailable([result], 'CRM deals');
    if (!Array.isArray(result.data)) throw new Error('CRM deals are unavailable');
    deals.push(...result.data);
    if (result.data.length < PAGE_SIZE) break;
  }
  return deals;
}
