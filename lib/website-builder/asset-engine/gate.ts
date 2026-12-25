import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { brandingMatchesKit, isScaffoldBranding, type BrandKit } from './brand-kit';
import { PAGE_TEMPLATES, SECTION_LAYOUTS } from './layout-library';
import type { AssetLedgerEntry, PictureSubstitution } from './picture-pipeline';

/**
 * The publish gate's asset-engine rules — and its picture rule, which
 * is that there is none (owner correction, Dec 25, 2026: "Don't block
 * pictures, I didn't want that. Just leaked pictures.").
 *
 * Pictures are never blocked. A wrong or leaked picture in a build is
 * cured by substitution — the right owned picture, or the platform
 * brand card — logged, before QA ever runs (correction.ts, invoked
 * from the save/publish path). What this gate verifies for engine-built
 * sites is the build's design provenance, which is not a picture:
 *
 * - a real brand kit is on record and the site's branding still equals
 *   it — no drift back to the un-chosen starter palette, ever;
 * - every page carries a page template from the layout library and
 *   every section a library layout — composition, not improvisation.
 *
 * Sites built before the engine (or hand-edited outside it) do not
 * carry the engine record and are judged by the publish gate's standing
 * rules alone — the engine's rules never retroactively block a site
 * that was never built through it.
 */

export type AssetEngineRecord = {
  version: 1;
  appliedAt: string;
  brandKit: BrandKit;
  pageTemplates: Record<string, string>;
  assetLedger: AssetLedgerEntry[];
  /** Every picture cure applied to this build — pipeline fills at
   * generation time and leaked-picture substitutions since — each with
   * its reason. The record of cures, never a list of blocks. */
  substitutions: PictureSubstitution[];
};

export type AssetEngineIssue = {
  code: string;
  page?: string;
  sectionId?: string;
  message: string;
};

export function assetEngineRecord(config: TenantSiteConfig): AssetEngineRecord | null {
  const record = config.meta?.assetEngine as AssetEngineRecord | undefined;
  if (!record || record.version !== 1 || !record.brandKit) return null;
  return record;
}

export function validateAssetEngineProvenance(config: TenantSiteConfig): AssetEngineIssue[] {
  const record = assetEngineRecord(config);
  if (!record) return [];
  const issues: AssetEngineIssue[] = [];

  if (isScaffoldBranding(config.branding) || !brandingMatchesKit(config, record.brandKit)) {
    issues.push({
      code: 'brand_kit_mismatch',
      message: `This site was built on the ${record.brandKit.businessName} brand kit (${record.brandKit.primaryColor} / ${record.brandKit.accentColor} on ${record.brandKit.backgroundColor}), but its branding no longer matches that kit. Restore the kit's colors before publishing — a build never ships wearing colors nobody chose.`,
    });
  }

  const knownTemplates = new Set(PAGE_TEMPLATES.map((template) => template.id));
  const knownLayouts = new Set(SECTION_LAYOUTS.map((layout) => layout.id));
  for (const page of config.pages || []) {
    const templateId = record.pageTemplates[page.slug];
    if (!templateId || !knownTemplates.has(templateId)) {
      issues.push({
        code: 'layout_missing',
        page: page.slug,
        message: `The ${page.slug} page has no page template from the layout library on record. Engine-built pages are composed from the library, not improvised.`,
      });
    }
    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      const layoutId = typeof section.settings?.layoutId === 'string' ? section.settings.layoutId : '';
      if (!layoutId || !knownLayouts.has(layoutId)) {
        issues.push({
          code: 'layout_missing',
          page: page.slug,
          sectionId: section.id,
          message: `This ${section.type} section carries no layout from the layout library. Engine-built sections are composed from named layouts, not improvised structure.`,
        });
      }
    }
  }

  return issues;
}
