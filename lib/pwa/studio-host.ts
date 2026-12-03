const PRIMARY_STUDIO_HOST = 'studio.elevateforhumanity.org';
const STUDIO_HOSTS = new Set([PRIMARY_STUDIO_HOST, 'dev-studio.elevateforhumanity.org']);
const ADMIN_ORIGIN = 'https://admin.elevateforhumanity.org';

/** Dedicated entry points only: studio paths and API calls keep Admin's existing guards. */
export function studioHostRedirect(rawHost: string, pathname: string, search: string, method: string): URL | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const host = rawHost.toLowerCase().replace(/:443$/, '');
  if (!STUDIO_HOSTS.has(host)) return null;
  if (pathname === '/') {
    const target = new URL('/studio', `https://${host}`);
    target.search = search;
    return target;
  }
  if (pathname === '/dashboard' || pathname === '/admin/dashboard' || pathname === '/phone') {
    const target = new URL(pathname === '/admin/dashboard' ? '/dashboard' : pathname, ADMIN_ORIGIN);
    target.search = search;
    return target;
  }
  return null;
}
