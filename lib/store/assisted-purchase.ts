// The generic cart grants a product entitlement. These catalog offers require a
// separate licensing, enrollment, app activation, or staffed delivery workflow.
export function licenseRequestHref(slug: string): string {
  return '/contact?topic=platform-licensing&product=' + encodeURIComponent(slug);
}

const assistedDownloads = new Set([
  'capital-readiness-guide', 'compliance-checklist', 'ferpa-guide', 'grant-guide',
  'grant-templates', 'interview-workbook', 'resume-templates', 'tax-toolkit', 'wioa-toolkit',
]);

export function dedicatedPurchasePath(product: { slug?: string | null; type?: string | null }): string | null {
  const slug = product.slug;
  if (!slug) return null;
  if (product.type === 'license') return licenseRequestHref(slug);
  if (slug === 'sam-gov-assistant') return '/store/sam-gov-assistant';
  if (slug === 'grants-navigator') return '/store/apps/grants';
  if (slug === 'community-hub') return '/store/add-ons/community-hub';
  if (product.type === 'course' || product.type === 'program' || product.type === 'addon' || assistedDownloads.has(slug))
    return '/contact?topic=store-delivery&product=' + encodeURIComponent(slug);
  return null;
}
