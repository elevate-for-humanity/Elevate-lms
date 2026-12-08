import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GET as devStudioManifest } from '@/apps/admin/app/manifest-dev-studio.json/route';

const registry = readFileSync('lib/pwa/registry.ts', 'utf8');
const registration = readFileSync('components/pwa/CanonicalPwaRegistration.tsx', 'utf8');
const hostedRegistration = readFileSync('components/pwa/AdminHostedPwaRegistration.tsx', 'utf8');
const worker = readFileSync('public/sw-dev-studio.js', 'utf8');
const runtimeWorker = readFileSync('apps/admin/public/sw-dev-studio.js', 'utf8');
const studioLayout = readFileSync('apps/admin/app/studio/layout.tsx', 'utf8');
const studioPage = readFileSync('apps/admin/app/studio/page.tsx', 'utf8');
const rootLayout = readFileSync('apps/admin/app/layout.tsx', 'utf8');
const middleware = readFileSync('apps/admin/middleware.ts', 'utf8');
const nextConfig = readFileSync('apps/admin/next.config.mjs', 'utf8');
const syncPwaPublic = readFileSync('scripts/sync-pwa-public.mjs', 'utf8');
const packagingContract = readFileSync('scripts/verify-pwa-packaging-contract.mjs', 'utf8');
const installPage = readFileSync('apps/admin/app/studio/install/page.tsx', 'utf8');

describe('Dev Studio standalone PWA contract', () => {
  it('registers dev-studio as a canonical application with its own worker, caches, manifest, and scope', () => {
    expect(registry).toContain(
      "'dev-studio': { workerPath: '/sw-dev-studio.js', cachePrefix: 'elevate-dev-studio-', manifestPath: '/manifest-dev-studio.json', scope: '/studio/' }",
    );
    expect(hostedRegistration).toContain("pathname === '/studio' || pathname.startsWith('/studio/')");
    expect(hostedRegistration).toContain("'dev-studio'");
  });

  it('gives the installed app an identity that opens straight into the Studio workspace', async () => {
    const manifest = await devStudioManifest().json();
    expect(manifest.name).toBe('Elevate Dev Studio');
    expect(manifest.id).toBe('org.elevateforhumanity.dev-studio');
    expect(manifest.start_url).toBe('/studio');
    expect(manifest.scope).toBe('/studio');
    expect(manifest.display).toBe('standalone');
    const iconSources = manifest.icons.map((icon: { src: string }) => icon.src);
    expect(iconSources).toContain('/install/dev-studio-192.png');
    expect(iconSources).toContain('/install/dev-studio-512.png');
    for (const icon of manifest.icons) {
      const png = readFileSync(`apps/admin/public${icon.src}`);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
  });

  it('keeps the dev-studio worker from ever caching authenticated pages, APIs, or task data', () => {
    // Identical canonical and runtime copies, never build-stamped: an Admin
    // release must not churn the installed app's registration (phone model).
    expect(runtimeWorker).toBe(worker);
    expect(worker).not.toContain('__CACHE_VERSION__');
    expect(worker).toContain("const CACHE_NAME = 'elevate-dev-studio-v1'");
    expect(worker).toContain("name.startsWith('elevate-dev-studio-')");
    // Pass-through fetch: the worker registers a listener only so the app
    // stays installable; it never responds from cache.
    expect(worker).toContain("self.addEventListener('fetch', () => {});");
    expect(worker).not.toContain('event.respondWith');
    expect(worker).not.toContain('incoming_call');
    // Only the app's own identity assets are precached — no pages, no data.
    expect(worker).toContain("'/manifest-dev-studio.json'");
    expect(worker).toContain("'/install/dev-studio-192.png'");
    expect(worker).toContain("'/install/dev-studio-512.png'");
  });

  it('protects sibling applications sharing the Admin origin', () => {
    expect(registration).toContain('scope: config.scope');
    expect(registration).toContain('knownWorkerPaths');
    expect(registration).toContain('knownCachePrefixes');
    expect(registration).toContain(
      'purgeBrokenPwaState(config.workerPath, config.cachePrefix)',
    );
  });

  it('renders the standalone app with its own identity and no phone receiver', () => {
    expect(studioLayout).toContain("manifest: '/manifest-dev-studio.json'");
    expect(studioLayout).toContain("applicationName: 'Dev Studio'");
    expect(studioLayout).toContain("themeColor: '#153052'");
    expect(rootLayout).toContain("requestHeaders.get('x-elevate-dev-studio-app') === '1'");
    expect(rootLayout).toContain('devStudioApp ? null :');
    expect(rootLayout).toContain('<AutomaticPhone admin />');
    expect(middleware).toContain("requestHeaders.set('x-elevate-dev-studio-app', '1')");
  });

  it('reuses the existing Studio surface and its authorization model — no second execution path', () => {
    // The standalone app's home is the existing Studio command workspace:
    // chat, task list, and task execution dispatch through the shared
    // /api/admin/dev-studio routes and the provider-neutral engineering
    // runner interface, behind the same session.
    expect(studioPage).toContain("from '@/components/studio/StudioCommandWorkspace'");
    expect(studioPage).toContain("await requireRole(['super_admin', 'admin'])");
    expect(middleware).toContain("pathname.startsWith('/api/admin/dev-studio')");
    expect(middleware).toContain("return ['super_admin', 'admin']");
  });

  it('ships the worker through the canonical packaging path', () => {
    expect(syncPwaPublic).toContain("'manifest-phone.json', 'sw-dev-studio.js'");
    expect(packagingContract).toContain("'manifest-phone.json', 'sw-dev-studio.js'");
    expect(nextConfig).toContain("source: '/sw-dev-studio.js'");
    expect(nextConfig).toContain("source: '/manifest-dev-studio.json'");
    expect(nextConfig).toContain("{ key: 'Service-Worker-Allowed', value: '/studio/' }");
  });

  it('points the install surface at the real app, inside its own scope', () => {
    expect(registry).toContain("'dev-studio': { name: 'Dev Studio', openPath: '/studio', installPath: '/studio/install' }");
    expect(installPage).toContain('PwaInstallButton');
    expect(installPage).toContain("manifest: '/manifest-dev-studio.json'");
    expect(middleware).toContain("'/studio/install'");
  });
});
