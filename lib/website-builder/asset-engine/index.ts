import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { applyBrandKit, type BrandKit } from './brand-kit';
import { assignLayouts } from './layout-library';
import { resolveSitePictures, type PicturePipelineDeps } from './picture-pipeline';
import type { AssetEngineRecord } from './gate';

export { resolveBrandKit, applyBrandKit, brandingMatchesKit, isScaffoldBranding, SCAFFOLD_BRANDING, parseBrandHexes, kitFromDesignTemplate, type BrandKit, type BrandKitResolution } from './brand-kit';
export { SECTION_LAYOUTS, PAGE_TEMPLATES, assignLayouts, layoutOf, type SectionLayout, type PageTemplate } from './layout-library';
export { PLATFORM_LIBRARY, PLATFORM_BRAND_CARD, NON_LIBRARY_IMAGE_PREFIXES, type PlatformImage } from './platform-library';
export { generateBrandGraphic, type GeneratedGraphicKind } from './generated-graphics';
export { resolveSitePictures, presentsOwnPeople, briefTerms, type AssetLedgerEntry, type PictureSubstitution, type PicturePipelineDeps, type OwnAsset, type LicensedCandidate } from './picture-pipeline';
export { validateAssetEngineProvenance, assetEngineRecord, type AssetEngineRecord, type AssetEngineIssue } from './gate';
export { correctLeakedPictures } from './correction';

/**
 * Run the asset engine over a generated draft, in the engine's order:
 *
 *   1. the brand kit goes in force (applyBrandKit) — the site's colors
 *      and typography are the business's own, at full strength;
 *   2. every page and section is composed from the layout library
 *      (assignLayouts) — structure comes from the library, with the
 *      generator's copy preserved;
 *   3. every picture is resolved through the pipeline
 *      (resolveSitePictures) — own photos, owned library, licensed
 *      acquisition, generated brand artwork, each with provenance;
 *   4. the whole run is recorded on the config (meta.assetEngine) so
 *      the publish gate can verify the build actually used the engine.
 *
 * The engine never invents copy and never drops a section: it owns
 * design decisions (kit, layout, pictures) and leaves the words to the
 * generator and the owner.
 */
export async function runAssetEngine(
  config: TenantSiteConfig,
  kit: BrandKit,
  deps: Omit<PicturePipelineDeps, 'brandKit'>,
): Promise<{ config: TenantSiteConfig; record: AssetEngineRecord }> {
  let working = applyBrandKit(config, kit);
  const assigned = assignLayouts(working);
  working = assigned.config;
  const resolved = await resolveSitePictures(working, { ...deps, brandKit: kit });
  working = resolved.config;

  const record: AssetEngineRecord = {
    version: 1,
    appliedAt: new Date().toISOString(),
    brandKit: kit,
    pageTemplates: assigned.pageTemplates,
    assetLedger: resolved.ledger,
    substitutions: resolved.substitutions,
  };
  working.meta = { ...(working.meta || {}), assetEngine: record };
  return { config: working, record };
}
