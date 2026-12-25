import { siteUrls } from '@/lib/utils/site-urls';

/** Product context only: never grants a role, subscription, or authoring access. */
export function builderCustomerEntry(destination: string) {
  try {
    const target = new URL(destination, siteUrls.site);
    if (target.origin !== new URL(siteUrls.site).origin &&
        target.origin !== 'https://store.elevateforhumanity.org') return null;
    if (target.username || target.password) return null;
    if (target.origin === new URL(siteUrls.site).origin &&
        (target.pathname === '/apps/website-builder' || target.pathname.startsWith('/apps/website-builder/'))) {
      return { name: 'Website Builder', destination: target.toString() };
    }
    if (target.origin === new URL(siteUrls.site).origin && target.pathname === '/apps/course-builder') {
      return { name: 'Course Builder', destination: target.toString() };
    }
    if (target.origin === new URL(siteUrls.site).origin &&
        (target.pathname === '/apps/invicta/studio' || target.pathname.startsWith('/apps/invicta/studio/') ||
          target.pathname === '/apps/invicta/start-trial')) {
      return { name: 'Invicta', destination: target.toString() };
    }
    // Course Builder's public product is available; its Admin editor is not a customer portal.
    if (target.pathname === '/store/course-builder') {
      return { name: 'Course Builder', destination: 'https://store.elevateforhumanity.org' + target.pathname + target.search + target.hash };
    }
    if (target.pathname === '/store' || target.pathname.startsWith('/store/')) {
      return { name: 'Elevate Store', destination: 'https://store.elevateforhumanity.org' + target.pathname + target.search + target.hash };
    }
  } catch { /* Invalid destinations have no product context. */ }
  return null;
}

export function websiteBuilderSignupHref() {
  return `${siteUrls.app}/signup?redirect=${encodeURIComponent(`${siteUrls.site}/apps/website-builder`)}`;
}
