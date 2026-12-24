import { describe, expect, it } from 'vitest';
import {
  hostPageAliasPath,
  isTenantAppSubdomainHost,
  tenantSlugFromAppHost,
} from '@/lib/tenant/middleware-tenant-routing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('middleware tenant routing', () => {
  it('extracts slug from app subdomain', () => {
    expect(tenantSlugFromAppHost('acme.app.elevateforhumanity.org')).toBe('acme');
    expect(isTenantAppSubdomainHost('acme.app.elevateforhumanity.org')).toBe(true);
  });

  it('rejects apex and nested hosts', () => {
    expect(tenantSlugFromAppHost('app.elevateforhumanity.org')).toBeNull();
    expect(tenantSlugFromAppHost('www.elevateforhumanity.org')).toBeNull();
    expect(tenantSlugFromAppHost('foo.bar.app.elevateforhumanity.org')).toBeNull();
  });

  it('extracts slug from single-level subdomain covered by the root certificate', () => {
    expect(tenantSlugFromAppHost('acme.elevateforhumanity.org')).toBe('acme');
    expect(tenantSlugFromAppHost('ACME.elevateforhumanity.org:443')).toBe('acme');
  });

  it('never treats reserved Elevate hosts as tenants', () => {
    for (const host of ['www', 'app', 'admin', 'lms', 'store', 'testing', 'portal', 'phone']) {
      expect(tenantSlugFromAppHost(`${host}.elevateforhumanity.org`)).toBeNull();
    }
    expect(tenantSlugFromAppHost('elevateforhumanity.org')).toBeNull();
    expect(tenantSlugFromAppHost('acme.example.com')).toBeNull();
  });

  it('strips port from host', () => {
    expect(tenantSlugFromAppHost('demo.app.elevateforhumanity.org:3000')).toBe('demo');
  });

  it('wires tenant subdomains into the actual Marketing middleware', () => {
    const source = readFileSync(join(process.cwd(), 'apps/marketing/middleware.ts'), 'utf8');
    expect(source).toContain('tenantSlugFromAppHost(host)');
    expect(source).toContain('rewriteTenantAppHostRequest');
    expect(source).toContain('rewriteCustomDomainRequest');
  });

  it('maps the Prestige Barber subdomain to its page inside the hub', () => {
    expect(tenantSlugFromAppHost('prestige-barber.elevateforhumanity.org')).toBe('prestige-barber');
    expect(hostPageAliasPath('prestige-barber')).toBe('/prestige-elevation/barber');
    expect(hostPageAliasPath('PRESTIGE-BARBER')).toBe('/prestige-elevation/barber');
  });

  it('leaves ordinary tenant slugs and reserved hosts out of the alias map', () => {
    expect(hostPageAliasPath('mesmerized-by-beauty')).toBeNull();
    expect(hostPageAliasPath('2exclusive-platinum-cleaning')).toBeNull();
    expect(hostPageAliasPath('www')).toBeNull();
  });

  it('wires the host page alias into the actual Marketing middleware before tenant lookup', () => {
    const source = readFileSync(join(process.cwd(), 'apps/marketing/middleware.ts'), 'utf8');
    expect(source).toContain('hostPageAliasPath(tenantSlug)');
    expect(source).toContain('rewriteHostPageAliasRequest');
    expect(source.indexOf('rewriteHostPageAliasRequest')).toBeLessThan(
      source.indexOf('rewriteTenantAppHostRequest(req, tenantSlug'),
    );
  });

  it('routes custom domains through x-tenant-host resolution', () => {
    const routingSource = readFileSync(
      join(process.cwd(), 'lib/tenant/middleware-tenant-routing.ts'),
      'utf8',
    );
    const slugSource = readFileSync(join(process.cwd(), 'lib/tenant/get-tenant-slug.ts'), 'utf8');
    expect(routingSource).toContain("requestHeadersWithTenant.set('x-tenant-host'");
    expect(slugSource).toContain("h.get('x-tenant-host')");
    expect(slugSource).toContain(".from('website_domains')");
  });
});
