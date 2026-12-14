import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveServerSupabaseRawEnv } from '@/lib/supabase/public-config';

// Nonstudent intake can arrive before a program is assigned. Use the same
// server-owned organization as the approval pipeline, never a form field.
export async function primaryProfileTenant(db: SupabaseClient): Promise<string> {
  const { url } = resolveServerSupabaseRawEnv();
  let slug = 'elevate-for-humanity';
  if (url && new URL(url).hostname === 'isdgjcdabhxxozarmxta.supabase.co') {
    slug = 'elevate-lms-qa';
  }
  const { data, error } = await db.from('tenants').select('id').eq('slug', slug).maybeSingle();
  if (error || !data?.id) throw new Error('Could not resolve the primary profile tenant');
  return data.id;
}
