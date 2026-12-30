/**
 * Unified public program catalog.
 * Supabase `programs` is the only publication/listing source.
 * No static merge and no fallback catalog.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';
import { normalizeProgramSectionKey, resolveCredentialLabel } from './category-normalize';
import { catalogTuitionDollars } from './catalog-tuition';

const ELEVATE_PROVIDER_SLUG = 'elevate';

export const PUBLIC_PROGRAM_COLUMNS =
  'id, slug, title, category, category_norm, description, excerpt, short_description, duration, duration_weeks, estimated_weeks, credential_type, credential_name, funding_tags, wioa_approved, funding_eligible, delivery_method, image_url, state_code, completion_rate, placement_rate, partner_name, tenant_id, published, is_active, status, tuition, price, total_cost';

export type CatalogProgram = {
  program_id: string; provider_name: string; provider_slug: string; title: string; slug: string;
  category: string | null; program_type?: string | null; wioa_eligible: boolean; funding_tags: string[];
  credential_type: string | null; credential_name: string | null; credential_authority?: string | null;
  duration_weeks: number | null; next_start_date?: string | null; seats_available?: number | null;
  delivery_mode: string | null; service_area?: string | null; city?: string | null; state: string | null;
  completion_rate: number | null; placement_rate: number | null;
};

export type ProgramsListingItem = {
  slug: string; title: string; description: string | null; category: string; sectionKey: string;
  duration: string | null; credential: string | null; funding_eligible: boolean;
  tuition: number | null; price_label: string | null;
};

type ProgramsRow = {
  id: string; slug: string; title: string; category: string | null; category_norm?: string | null;
  description?: string | null; excerpt?: string | null; short_description?: string | null;
  duration?: string | null; duration_weeks?: number | null; estimated_weeks?: number | null;
  credential_type?: string | null; credential_name?: string | null; funding_tags?: string[] | null;
  wioa_approved?: boolean | null; funding_eligible?: boolean | null; delivery_method?: string | null;
  image_url?: string | null; state_code?: string | null; completion_rate?: number | null;
  placement_rate?: number | null; partner_name?: string | null; tenant_id?: string | null;
  tuition?: number | string | null; price?: number | string | null; total_cost?: number | string | null;
};

export type LoadProgramCatalogParams = {
  q?: string; category?: string; wioaOnly?: boolean; state?: string; providerSlug?: string;
  page?: number; perPage?: number; elevateOnly?: boolean;
};

export type LoadProgramCatalogResult = {
  programs: CatalogProgram[]; total: number; page: number; perPage: number; totalPages: number; error?: string;
};

function escapeIlike(term: string): string { return term.replace(/[%_\\]/g, '\\$&'); }

export function mapProgramsRowToCatalog(row: ProgramsRow, providerSlug = ELEVATE_PROVIDER_SLUG): CatalogProgram {
  return {
    program_id: row.id,
    provider_name: row.partner_name?.trim() || PLATFORM_DEFAULTS.orgName,
    provider_slug: providerSlug,
    title: row.title,
    slug: row.slug,
    category: row.category_norm ?? row.category,
    program_type: 'program',
    wioa_eligible: Boolean(row.wioa_approved ?? row.funding_eligible),
    funding_tags: row.funding_tags ?? [],
    credential_type: row.credential_type ?? null,
    credential_name: resolveCredentialLabel(row),
    credential_authority: null,
    duration_weeks: row.duration_weeks ?? row.estimated_weeks ?? null,
    next_start_date: null,
    seats_available: null,
    delivery_mode: row.delivery_method ?? null,
    service_area: null,
    city: null,
    state: row.state_code ?? 'IN',
    completion_rate: row.completion_rate ?? null,
    placement_rate: row.placement_rate ?? null,
  };
}

export function mapProgramsRowToListing(row: ProgramsRow): ProgramsListingItem {
  let description = row.short_description ?? row.excerpt ?? row.description ?? null;
  if (description && !/[.!?]$/.test(description.trim())) {
    const lastStop = Math.max(description.lastIndexOf('.'), description.lastIndexOf('!'), description.lastIndexOf('?'));
    description = lastStop > 20 ? description.slice(0, lastStop + 1) : null;
  }
  const weeks = row.duration_weeks ?? row.estimated_weeks;
  // Canonical price derivation — the same precedence the program pages,
  // checkout and the pricing API use (catalogTuitionDollars): programs.price
  // is the one catalog figure. The legacy tuition column must never outrank
  // it on the /programs index (it carried $3,550 for Business Management
  // against the canonical $4,900, Dec 30, 2026 resolution lane A).
  const derivedTuition = catalogTuitionDollars(row);
  const tuition = derivedTuition > 0 ? derivedTuition : null;
  return {
    slug: row.slug,
    title: row.title,
    description,
    category: row.category ?? 'Other',
    sectionKey: normalizeProgramSectionKey(row.category, row.category_norm),
    duration: row.duration?.trim() || (weeks != null && weeks > 0 ? `${weeks} weeks` : null),
    credential: resolveCredentialLabel(row),
    funding_eligible: Boolean(row.wioa_approved ?? row.funding_eligible),
    tuition,
    price_label: tuition !== null ? `$${tuition.toLocaleString('en-US')}` : null,
  };
}

function basePublishedQuery(client: SupabaseClient) {
  return client.from('programs').select(PUBLIC_PROGRAM_COLUMNS, { count: 'exact' })
    .eq('published', true).eq('is_active', true).neq('status', 'archived');
}

export async function loadProgramCatalog(client: SupabaseClient, params: LoadProgramCatalogParams = {}): Promise<LoadProgramCatalogResult> {
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(50, Math.max(1, params.perPage ?? 20));
  const offset = (page - 1) * perPage;
  const q = params.q?.trim() ?? '';
  const providerSlug = params.providerSlug?.trim() ?? '';
  let query = basePublishedQuery(client);

  if (params.wioaOnly) query = query.eq('wioa_approved', true);
  if (params.state) query = query.eq('state_code', params.state.toUpperCase());
  if (params.category) query = query.or(`category.eq.${params.category},category_norm.eq.${params.category}`);
  if (q) {
    const safe = escapeIlike(q);
    query = query.or(`title.ilike.%${safe}%,slug.ilike.%${safe}%,credential_name.ilike.%${safe}%,credential_type.ilike.%${safe}%,description.ilike.%${safe}%`);
  }

  if (providerSlug && providerSlug !== ELEVATE_PROVIDER_SLUG) {
    const { data: tenant } = await client.from('tenants').select('id, slug, name').eq('slug', providerSlug).maybeSingle();
    if (tenant?.id) query = query.eq('tenant_id', tenant.id);
    else return { programs: [], total: 0, page, perPage, totalPages: 0 };
  } else if (params.elevateOnly) {
    query = query.or('tenant_id.not.is.null,partner_name.not.is.null');
  }

  const { data, count, error } = await query.order('title', { ascending: true }).range(offset, offset + perPage - 1);
  if (error) {
    logger.error('[loadProgramCatalog] query failed', new Error(error.message));
    return { programs: [], total: 0, page, perPage, totalPages: 0, error: error.message };
  }
  const programs = ((data ?? []) as ProgramsRow[]).map((row) => mapProgramsRowToCatalog(row, providerSlug || ELEVATE_PROVIDER_SLUG));
  const total = count ?? programs.length;
  return { programs, total, page, perPage, totalPages: Math.ceil(total / perPage) };
}

export async function loadPublishedProgramsListing(
  client: SupabaseClient,
  options?: { suppressSlugs?: Set<string> },
): Promise<{ programs: ProgramsListingItem[]; error?: string; source: 'database' }> {
  const { data, error } = await basePublishedQuery(client).order('title', { ascending: true });
  if (error) {
    logger.error('[loadPublishedProgramsListing] query failed', new Error(error.message));
    return { programs: [], error: error.message, source: 'database' };
  }
  const suppressed = options?.suppressSlugs ?? new Set<string>();
  const programs = ((data ?? []) as ProgramsRow[]).filter((row) => row.slug && !suppressed.has(row.slug)).map(mapProgramsRowToListing);
  return { programs, source: 'database' };
}
