import { createPublicClient } from '@/lib/supabase/public';

export const NON_INDEXABLE_PROGRAM_PATHS = new Set([
  '/programs/technology',
  '/programs/business',
  '/programs/entrepreneurship',
  '/programs/skilled-trades',
]);

export async function readPublishedProgramSlugs(): Promise<Set<string>> {
  const { data, error, count } = await createPublicClient()
    .from('programs')
    .select('slug', { count: 'exact' })
    .eq('published', true)
    .eq('is_active', true)
    .neq('status', 'archived');
  if (error) throw new Error(`Public programs query failed (${error.code})`);
  if (!data || (count != null && count !== data.length)) {
    throw new Error('Public programs query did not return the complete catalog');
  }
  return new Set(data.map((program) => program.slug));
}

export async function loadPublishedProgramSlugs(): Promise<Set<string>> {
  try {
    return await readPublishedProgramSlugs();
  } catch {
    return new Set();
  }
}
