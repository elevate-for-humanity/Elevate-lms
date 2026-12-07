import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveEmployerAdminPreview } from '@/lib/admin/employer-preview';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getEmployerRecord, getEmployerRecordById } from './employer-context';

export async function resolveEmployerPortalReader(session: SupabaseClient, actorId: string, isAdmin: boolean) {
  if (isAdmin) {
    const preview = await resolveEmployerAdminPreview();
    if (preview?.actorId === actorId) {
      const reader = await requireAdminClient();
      const employer = await getEmployerRecordById(reader, preview.employerId);
      return { reader, employer, previewing: true };
    }
  }
  return { reader: session, employer: await getEmployerRecord(session, actorId), previewing: false };
}
