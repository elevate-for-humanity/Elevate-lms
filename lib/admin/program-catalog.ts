import type { SupabaseClient } from '@supabase/supabase-js';

export async function loadAdminProgramCatalog(db: SupabaseClient) {
  const programs = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db
      .from('programs')
      .select(
        'id,slug,title,name,description,short_description,category,status,published,is_active,archived_at,training_hours,duration_weeks,credential,tuition,created_at,updated_at',
      )
      .order('title', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 499);
    if (error) throw new Error('PROGRAM_CATALOG_UNAVAILABLE');
    programs.push(...(data ?? []));
    if ((data ?? []).length < 500) break;
  }
  // A catalog is a published offering, not an archive or a QA curriculum.
  return programs.filter(
    (program) =>
      program.published === true &&
      program.status !== 'archived' &&
      !program.archived_at &&
      !['qa', 'quality assurance'].includes(
        String(program.category ?? '')
          .trim()
          .toLowerCase(),
      ) &&
      !/^\[qa/i.test(String(program.title ?? '').trim()) &&
      !/^qa[-_]/i.test(String(program.slug ?? '')),
  );
}

export type CatalogProgram = Awaited<ReturnType<typeof loadAdminProgramCatalog>>[number];

export function catalogGroups(programs: CatalogProgram[]) {
  const groups = new Map<string, CatalogProgram[]>();
  for (const program of programs) {
    const category =
      String(program.category ?? '')
        .trim()
        .toLowerCase() || 'uncategorized';
    const rows = groups.get(category) ?? [];
    rows.push(program);
    groups.set(category, rows);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function catalogTrainingHours(
  program: Pick<CatalogProgram, 'training_hours'>,
): number | null {
  if (program.training_hours === null || program.training_hours === undefined) return null;
  const hours = Number(program.training_hours);
  return Number.isFinite(hours) && hours >= 0 ? hours : null;
}

export function catalogLastUpdated(programs: CatalogProgram[]): string | null {
  const timestamps = programs
    .map((program) => Date.parse(program.updated_at || program.created_at || ''))
    .filter(Number.isFinite);
  return timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null;
}
