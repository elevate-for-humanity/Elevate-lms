import type { SupabaseClient } from '@supabase/supabase-js';

export async function loadReminderProfiles(db: SupabaseClient, userIds: string[]) {
  const uniqueIds = [...new Set(userIds)];
  const profiles: { id: string; full_name: string | null; email: string }[] = [];
  // Complete bounded reads before enqueuing any delivery.
  const batchSize = 100;
  for (let offset = 0; offset < uniqueIds.length; offset += batchSize) {
    const ids = uniqueIds.slice(offset, offset + batchSize);
    const { data, error } = await db.from('profiles').select('id, full_name, email').in('id', ids);
    if (error) throw new Error('The reminder recipient profiles could not be loaded.');
    const resolved = new Set((data ?? []).filter(row => row.email).map(row => row.id));
    if (!data || data.length !== ids.length || !ids.every(id => resolved.has(id))) return null;
    profiles.push(...data);
  }
  return profiles;
}
