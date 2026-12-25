/**
 * Client-safe mirror of the tenant-host rules in
 * `lib/tenant/middleware-tenant-routing.ts` and the marketing middleware's
 * `ELEVATE_PUBLIC_HOSTS` set.
 *
 * A request is a TENANT SITE request when it arrives on:
 *  - a customer custom domain (anything that is not an Elevate host, a
 *    deployment host, or localhost), or
 *  - a tenant app subdomain: a single non-reserved label under
 *    `.elevateforhumanity.org` (or the legacy `.app.elevateforhumanity.org`).
 *
 * The middleware rewrites those requests to `/tenant-site`, but the browser
 * URL — and therefore `usePathname()` — keeps the visitor-facing path, so
 * client chrome cannot classify them by path. The hostname is the only
 * client-visible signal, which is why this mirror exists. Keep the lists
 * below in sync with the middleware sources named above.
 */

const RESERVED_SUBDOMAINS = new Set([
  'www', 'app', 'admin', 'lms', 'portal', 'store', 'testing', 'phone', 'mail', 'email', 'webmail',
  'smtp', 'api', 'cdn', 'assets', 'static', 'docs', 'status', 'staging', 'dev', 'preview',
  'ns1', 'ns2', 'ns3', 'ftp', 'autodiscover',
]);

/** First-party Elevate hosts that serve the platform's own pages, never a tenant site. */
const ELEVATE_PUBLIC_HOSTS = new Set([
  'elevateforhumanity.org',
  'www.elevateforhumanity.org',
  'app.elevateforhumanity.org',
  'admin.elevateforhumanity.org',
  'portal.elevateforhumanity.org',
  'store.elevateforhumanity.org',
  'testing.elevateforhumanity.org',
  // First-party business served from the main app's own routes.
  'supersonicfastcash.org',
  'www.supersonicfastcash.org',
]);

const DEPLOYMENT_HOST_SUFFIXES = ['.northflank.app', '.run.app'] as const;

function tenantSlugFromHost(host: string): string | null {
  const suffix = host.endsWith('.app.elevateforhumanity.org')
    ? '.app.elevateforhumanity.org'
    : host.endsWith('.elevateforhumanity.org')
      ? '.elevateforhumanity.org'
      : null;
  if (!suffix) return null;
  const slug = host.slice(0, -suffix.length);
  if (!slug || slug.includes('.') || RESERVED_SUBDOMAINS.has(slug)) return null;
  return slug;
}

export function isTenantSiteHost(hostname: string | null | undefined): boolean {
  const host = (hostname || '').split(',')[0].trim().split(':')[0].toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (DEPLOYMENT_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  if (ELEVATE_PUBLIC_HOSTS.has(host)) return false;
  if (host.endsWith('.elevateforhumanity.org')) return tenantSlugFromHost(host) !== null;
  return true;
}

/** Class the pre-paint bootstrap adds to <html> on tenant hosts. */
export const TENANT_HOST_CLASS = 'efh-tenant-host';

/**
 * Inline script for the document <head>: classifies the host before first
 * paint so platform chrome can be suppressed with no flash of the parent
 * brand on a tenant site. Self-contained on purpose (no imports can run
 * that early); it implements the same rules as `isTenantSiteHost`. On a
 * tenant host it also injects its own <style> node — deliberately NOT
 * keyed on the <html> class, because hydration may reset <html> attributes
 * while an imperatively added style node survives — so the suppression
 * holds continuously until the chrome boundary removes the chrome from
 * the DOM. Written with single-quoted JS strings only: an escaped quote
 * here is a parse error that silently kills the whole snippet.
 */
export const tenantHostBootstrap = `(function(){try{var h=(location.hostname||'').toLowerCase();var R={www:1,app:1,admin:1,lms:1,portal:1,store:1,testing:1,phone:1,mail:1,email:1,webmail:1,smtp:1,api:1,cdn:1,assets:1,static:1,docs:1,status:1,staging:1,dev:1,preview:1,ns1:1,ns2:1,ns3:1,ftp:1,autodiscover:1};var P={'elevateforhumanity.org':1,'www.elevateforhumanity.org':1,'app.elevateforhumanity.org':1,'admin.elevateforhumanity.org':1,'portal.elevateforhumanity.org':1,'store.elevateforhumanity.org':1,'testing.elevateforhumanity.org':1,'supersonicfastcash.org':1,'www.supersonicfastcash.org':1};var t=false;if(h&&h!=='localhost'&&h!=='127.0.0.1'&&h!=='::1'&&!/\\.(northflank\\.app|run\\.app)$/.test(h)&&!P[h]){if(/\\.elevateforhumanity\\.org$/.test(h)){var s=h.replace(/\\.(app\\.)?elevateforhumanity\\.org$/,'');t=!!s&&s.indexOf('.')===-1&&!R[s];}else{t=true;}}if(t){document.documentElement.classList.add('${TENANT_HOST_CLASS}');var st=document.createElement('style');st.id='efh-tenant-host-style';st.textContent='.platform-chrome{display:none!important}';document.head.appendChild(st);}}catch(e){}})();`;
