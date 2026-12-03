import { createPublicClient } from '@/lib/supabase/public';

export async function loadPublishedProgramSlugs(): Promise<Set<string>> {
  try {
    const { data, error } = await createPublicClient()
      .from('programs')
      .select('slug')
      .eq('published', true)
      .eq('is_active', true)
      .neq('status', 'archived');

    if (error) return new Set();
    return new Set((data ?? []).map((program) => program.slug));
  } catch {
    return new Set();
  }
}
