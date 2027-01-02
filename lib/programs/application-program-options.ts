import type { SupabaseClient } from '@supabase/supabase-js';
import { catalogTuitionDollars } from '@/lib/programs/catalog-tuition';
import { ALL_PROGRAMS } from '@/lib/programs/static-registry';

export type ApplicationProgramOption = {
  slug: string;
  title: string;
  /**
   * Canonical tuition in dollars (public.programs.price, via
   * catalogTuitionDollars precedence), carried so the application can quote
   * the selected program's own deposit/installment terms — e.g. the self-pay
   * autopay disclosure. Absent when the row carries no price; surfaces then
   * fall back to standard wording rather than guessing a figure.
   */
  price?: number;
};

/**
 * Canonical application program list (Dec 7, 2026 platform sweep, item 7).
 *
 * Before this module the three application surfaces disagreed: the standard
 * form hard-coded 12 programs, PARIS listed every published DB row (~73,
 * including partner short courses like CPR certification and TB validation),
 * and the program-holder form used a fourth hand-maintained registry with
 * near-duplicate names. The single source is now the published `programs`
 * table — the same source as the public catalog — restricted to rows whose
 * `kind` is 'program' (migration 20261207120000_program_kind.sql). Short
 * courses and microcourses remain in the catalog; they are not programs an
 * applicant picks in an application program question.
 *
 * Titles come from the same DB rows the catalog renders, so a program shows
 * one name everywhere, subject to the display-title overrides below
 * (cosmetology-apprenticeship displays as "Cosmetology" on every
 * application surface).
 */

/**
 * Display-title overrides, keyed by slug. The DB `programs.title` is the
 * primary display name, but until that row is corrected an override here
 * keeps application surfaces on the owner-approved display name.
 *
 * cosmetology-apprenticeship: owner finding, Dec 17, 2026 — applicants do
 * not recognize the program under its registered-occupation title
 * ("Hair Stylist Apprenticeship"); it must display as "Cosmetology".
 * RAPIDS/legal references to the registered occupation are unaffected.
 * Remove this entry once the DB title itself reads "Cosmetology".
 */
export const APPLICATION_DISPLAY_TITLE_OVERRIDES: Readonly<Record<string, string>> = {
  'cosmetology-apprenticeship': 'Cosmetology',
};

function displayTitle(slug: string, title: string): string {
  return APPLICATION_DISPLAY_TITLE_OVERRIDES[slug] ?? title;
}

/** The cosmetology program's canonical slug (catalog title: "Hair Stylist Apprenticeship"). */
export const COSMETOLOGY_PROGRAM_SLUG = 'cosmetology-apprenticeship';

/**
 * Applicant-facing label for one program choice in the application pickers
 * (Dec 18, 2026, Elizabeth's order). Cosmetology applicants could not find
 * their program because the choice carried only the catalog title "Hair
 * Stylist Apprenticeship" — the combined "Cosmetology / Hairstylist" label
 * names both, while the option value stays the cosmetology slug so the
 * selection records the cosmetology program. Every other program keeps its
 * catalog title. Spanish mirrors the same combined label.
 */
export function applicationProgramOptionLabel(
  option: ApplicationProgramOption,
  locale: 'en' | 'es',
): string {
  if (option.slug === COSMETOLOGY_PROGRAM_SLUG) {
    return locale === 'es' ? 'Cosmetología / Estilista' : 'Cosmetology / Hairstylist';
  }
  return option.title;
}

/** Slugs backfilled as kind='short_course' by the program-kind migration. */
export const SHORT_COURSE_PROGRAM_SLUGS: ReadonlySet<string> = new Set([
  'enchanted-hearts-cpr-certification',
  'enchanted-hearts-cpr-instructor',
  'enchanted-hearts-tb-validation',
  'enchanted-hearts-skills-lab',
  'enchanted-hearts-qma-insulin',
  'enchanted-hearts-cna-qma-remediation',
  'cpr-first-aid',
]);

type ProgramRow = {
  slug?: string | null;
  title?: string | null;
  kind?: string | null;
  price?: number | string | null;
  total_cost?: number | string | null;
};

/** A row is an application program unless it is explicitly a short course. */
export function isApplicationProgramRow(row: ProgramRow): boolean {
  return (row.kind ?? 'program') === 'program';
}

export function toApplicationProgramOptions(
  rows: readonly ProgramRow[],
): ApplicationProgramOption[] {
  const seen = new Set<string>();
  const options: ApplicationProgramOption[] = [];
  for (const row of rows) {
    const slug = String(row.slug ?? '').trim();
    const title = String(row.title ?? '').trim();
    if (!slug || !title || seen.has(slug) || !isApplicationProgramRow(row)) continue;
    seen.add(slug);
    const price = catalogTuitionDollars(row);
    options.push({
      slug,
      title: displayTitle(slug, title),
      ...(price > 0 ? { price } : {}),
    });
  }
  return options;
}

/**
 * Loads the canonical list. Returns null when the query fails (including the
 * window before the kind migration deploys) or returns nothing, so callers
 * can fall back to fallbackApplicationProgramOptions().
 */
export async function loadApplicationProgramOptions(
  client: SupabaseClient,
  opts: { requireOpenEnrollment?: boolean; timeoutMs?: number } = {},
): Promise<ApplicationProgramOption[] | null> {
  let query = client
    .from('programs')
    .select('slug,title,kind,price,total_cost')
    .eq('is_active', true)
    .eq('published', true)
    .neq('status', 'archived')
    .order('display_order', { ascending: true, nullsFirst: false })
    .order('title', { ascending: true });
  if (opts.requireOpenEnrollment) {
    query = query.in('enrollment_state', ['open', 'waitlist']);
  }
  const { data, error } = await query.abortSignal(AbortSignal.timeout(opts.timeoutMs ?? 10000));
  if (error || !data?.length) return null;
  const options = toApplicationProgramOptions(data as ProgramRow[]);
  return options.length ? options : null;
}

/**
 * Static fallback (DB unreachable / kind column not yet deployed): the static
 * registry minus the known short-course slugs, so the fallback never
 * reintroduces the short-courses-as-programs defect.
 */
export function fallbackApplicationProgramOptions(): ApplicationProgramOption[] {
  return ALL_PROGRAMS.filter((program) => !SHORT_COURSE_PROGRAM_SLUGS.has(program.slug)).map(
    (program) => ({ slug: program.slug, title: displayTitle(program.slug, program.title) }),
  );
}
