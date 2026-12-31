/**
 * Single loader for /programs/[program].
 *
 * Supabase publication is authoritative. The requested slug must match an exact
 * published, active `programs` row. Static ProgramSchema files may enrich that
 * same exact slug and provide a bounded availability fallback when Supabase
 * cannot be reached, but never override a confirmed unpublished/missing row.
 *
 * Legacy slugs in PROGRAM_SLUG_ALIASES resolve to their canonical program
 * before lookup (Dec 7, 2026 registry dedupe). The loaded program then
 * carries the canonical slug, and the [program] page permanent-redirects
 * the legacy URL to the canonical one. 'automotive-technician' is not an
 * alias: it is its own program (Dec 13, 2026 correction) and loads its own
 * record.
 */
import { getStaticProgram, normalizePublicProgram } from '@/data/programs/index';
import { PROGRAM_SLUG_ALIASES } from '@/lib/program-registry';
import { createPublicClient } from '@/lib/supabase/public';
import { buildProgramSchemaFromDb, type DbProgramRow } from '@/lib/programs/build-program-schema';
import type { ProgramSchema } from '@/lib/programs/program-schema';
import { getProgramHeroImage, getProgramImageAlt } from '@/lib/images/programImages';
import { isWithdrawnProgram } from './withdrawn-programs.mjs';
import { catalogTuitionDollars, isVehicleTraining } from './catalog-tuition';

export type LoadedProgramPage = {
  program: ProgramSchema;
  synthesized: boolean;
};

type PublishedDbProgramRow = DbProgramRow & {
  price?: number | string | null;
  total_cost?: number | string | null;
  published?: boolean | null;
  is_active?: boolean | null;
  status?: string | null;
};

type PublishedProgramLookup =
  | { status: 'found'; row: PublishedDbProgramRow }
  | { status: 'not_found' }
  | { status: 'unavailable' };

function withCanonicalProgramMedia(program: ProgramSchema, slug: string): ProgramSchema {
  return normalizePublicProgram({
    ...program,
    heroImage: getProgramHeroImage(slug),
    heroImageAlt: getProgramImageAlt(slug, program.heroImageAlt || program.title),
  });
}

async function fetchPublishedDbProgram(slug: string): Promise<PublishedProgramLookup> {
  try {
    // Client initialization can fail before a query exists. Use the same
    // governed outage rules as a failed read, including withdrawn slugs.
    const db = createPublicClient();
    if (!db) return { status: 'unavailable' };

    const { data: row, error } = await db
      .from('programs')
      .select('slug,title,description,short_description,credential,duration_weeks,estimated_weeks,tuition,price,total_cost,image_url,category,published,is_active,status')
      .eq('slug', slug)
      .eq('published', true)
      .eq('is_active', true)
      .neq('status', 'archived')
      // Dec 7, 2026: this lookup had NO timeout, so a stalled DB call
      // blocked notFound() indefinitely and unknown slugs rendered as an
      // endless spinner instead of the not-found page.
      .abortSignal(AbortSignal.timeout(8000))
      .maybeSingle();

    if (error) return { status: 'unavailable' };
    return row
      ? { status: 'found', row: row as PublishedDbProgramRow }
      : { status: 'not_found' };
  } catch {
    // Dedicated, governed program routes provide their own static fallback.
    // A transient CMS/network failure must not turn those public routes into a
    // server error before the route can apply that fallback.
    return { status: 'unavailable' };
  }
}

export async function loadProgramForPage(rawSlug: string): Promise<LoadedProgramPage | null> {
  const requested = rawSlug.toLowerCase().trim();
  if (!requested) return null;
  const slug = PROGRAM_SLUG_ALIASES[requested] ?? requested;

  const lookup = await fetchPublishedDbProgram(slug);
  const staticProgram = getStaticProgram(slug);

  // Confirmed absence remains authoritative. During a database/network outage,
  // an exact governed static record keeps an already-known program page usable.
  // Dynamic-only programs still fail closed because they have no audited
  // fallback record.
  if (lookup.status === 'not_found') return null;
  if (lookup.status === 'unavailable') {
    // A static teaching record does not authorize reopening a withdrawn offering.
    // The separate approved bookkeeping video page does not use this loader.
    if (isWithdrawnProgram(slug) || staticProgram?.slug !== slug) return null;
    return {
      program: withCanonicalProgramMedia(staticProgram, slug),
      synthesized: false,
    };
  }

  // Keep the authored curriculum and partner information. The first render,
  // embedded calculator and enrollment invoice must quote the same amount.
  const authored = staticProgram?.slug === slug ? staticProgram : null;
  let program = authored ?? buildProgramSchemaFromDb(lookup.row);
  // Canonical tuition: the published program row is the single source every
  // surface quotes. catalogTuitionDollars applies the price-first precedence
  // (public.programs.price before tuition/total_cost), so a static record's
  // authored figure never overrides the published row on any program page.
  // Vehicle training has applied this rule since its Dec 2026 correction; it
  // now applies to every program. When the row carries no positive price the
  // authored/derived figure stands — a missing price is never invented here —
  // except vehicle training, which keeps its governed 'Contact admissions'
  // fallback exactly as before.
  const catalogDollars = catalogTuitionDollars(lookup.row);
  const catalogCents = Math.round(catalogDollars * 100);
  if (Number.isSafeInteger(catalogCents) && catalogCents > 0) {
    const selfPayCost = (catalogCents / 100).toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
    });
    program = { ...program, selfPayCost };
  } else if (isVehicleTraining(slug)) {
    program = { ...program, selfPayCost: 'Contact admissions' };
  }

  return {
    program: withCanonicalProgramMedia(program, slug),
    synthesized: !authored,
  };
}

export async function loadProgramMetadataSource(slug: string): Promise<{
  title: string;
  description: string;
  image?: string;
} | null> {
  const loaded = await loadProgramForPage(slug);
  if (!loaded) return null;
  const { program } = loaded;
  return {
    title: program.metaTitle || `${program.title} | Elevate for Humanity`,
    description: program.metaDescription || program.subtitle,
    image: program.heroImage,
  };
}
