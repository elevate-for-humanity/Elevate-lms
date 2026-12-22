import { describe, expect, it } from 'vitest';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { applyWebsiteDesign } from '@/lib/website-builder/design-choices';
import { readFileSync } from 'node:fs';
import paulSite from '../../scripts/content/paul-mcintosh-site.json';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

describe('premium website publication', () => {
  it('marks new designs premium without mutating existing customer branding', () => {
    const original = buildDefaultSiteConfig({ organizationName: 'Customer' });
    const next = applyWebsiteDesign(original, { template: 'creative' });
    expect(next.meta?.designQuality).toBe('premium');
    expect(original.meta?.designQuality).toBeUndefined();
    expect(next.branding).toEqual(original.branding);
  });
  it('keeps incomplete drafts editable but blocks publication of a plain scaffold', () => {
    const config = applyWebsiteDesign(buildDefaultSiteConfig({ organizationName: 'Customer' }), {});
    expect(validateSiteConfig(config).valid).toBe(true);
    const result = validateSiteConfig(config, { forPublication: true });
    expect(result.valid).toBe(false);
    expect(result.errors.map(issue => issue.code)).toContain('premium_missing_image');
    expect(result.errors.map(issue => issue.code)).toContain('premium_incomplete_home');
    expect(result.errors.map(issue => issue.code)).toContain('premium_repetitive_layout');
  });
  it('requires actual media rather than treating a generated image brief as an asset', () => {
    const config = applyWebsiteDesign(buildDefaultSiteConfig({ organizationName: 'Customer' }), {});
    config.pages![0].sections.push({ id: 'story-photo', type: 'rich_text', content: { title: 'Our story', imageBrief: 'Approved founder portrait' } });
    expect(validateSiteConfig(config).errors.some(issue => issue.code === 'premium_unresolved_image')).toBe(false);
    expect(validateSiteConfig(config, { forPublication: true }).errors.some(issue => issue.code === 'premium_unresolved_image')).toBe(true);
  });
  it('preserves publication behavior for existing projects that did not opt in', () => {
    const config = buildDefaultSiteConfig({ organizationName: 'Existing business' });
    expect(validateSiteConfig(config, { forPublication: true }).valid).toBe(true);
  });
  it('publishes the complete brief-driven portfolio with a real résumé PDF and page destinations', () => {
    const result = validateSiteConfig(paulSite as TenantSiteConfig, { forPublication: true });
    expect(result).toMatchObject({ valid: true, errors: [], warnings: [], pageCount: 5 });
    expect(result.sectionCount).toBeGreaterThan(30);
    const homeLinks = JSON.stringify(paulSite.pages[0].sections);
    for (const page of paulSite.pages.slice(1)) expect(homeLinks).toContain(page.slug);
    const resume = readFileSync('public/docs/paul-mcintosh/Paul-McIntosh-Resume.pdf');
    expect(resume.subarray(0, 5).toString()).toBe('%PDF-');
    expect(JSON.stringify(paulSite)).toContain('January 15, 2027');
    expect(JSON.stringify(paulSite)).toContain('Y&M Productions Academy');
  });
});
