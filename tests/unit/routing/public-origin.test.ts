/**
 * Regression coverage for the shared base-URL defect (Dec 13, 2026):
 * cancelling a store PayPal checkout returned buyers to
 * https://0.0.0.0:3000/store/cart?error=payment-cancelled, and sign-out
 * redirected to https://0.0.0.0:3000/. Both came from deriving a public
 * origin from `request.url` / `request.nextUrl.origin`, which carry the
 * container's internal bind origin behind the production proxy hop.
 *
 * These tests pin the shared derivation (lib/routing/public-origin.ts,
 * lib/routing/internal-origin.ts, lib/routing/lms-host.ts): a production
 * derivation must never yield an internal bind origin, and the two
 * observed surfaces must resolve to their canonical origins.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  isInternalOrigin,
  sanitizePublicOrigin,
  configuredServiceOrigin,
} from '@/lib/routing/internal-origin';
import { getPublicOrigin, publicUrl } from '@/lib/routing/public-origin';
import { CANONICAL_LMS_ORIGIN, resolveLmsHost } from '@/lib/routing/lms-host';
import { siteUrls } from '@/lib/utils/site-urls';

const STORE_ORIGIN = 'https://store.elevateforhumanity.org';
const INTERNAL = 'https://0.0.0.0:3000';

function internalRequest(headers: Record<string, string> = {}): Request {
  return new Request(`${INTERNAL}/store/cart-checkout`, { headers });
}

describe('isInternalOrigin / sanitizePublicOrigin', () => {
  it('recognizes internal bind origins', () => {
    expect(isInternalOrigin('https://0.0.0.0:3000')).toBe(true);
    expect(isInternalOrigin('http://localhost:3000')).toBe(true);
    expect(isInternalOrigin('http://127.0.0.1:8080')).toBe(true);
    expect(isInternalOrigin('https://lms.elevateforhumanity.org')).toBe(false);
    expect(isInternalOrigin('not a url')).toBe(false);
    expect(isInternalOrigin(undefined)).toBe(false);
  });

  it('sanitizes an internal or missing env origin to the canonical fallback', () => {
    expect(sanitizePublicOrigin('https://0.0.0.0:3000', STORE_ORIGIN)).toBe(STORE_ORIGIN);
    expect(sanitizePublicOrigin('http://localhost:3000/', STORE_ORIGIN)).toBe(STORE_ORIGIN);
    expect(sanitizePublicOrigin('', STORE_ORIGIN)).toBe(STORE_ORIGIN);
    expect(sanitizePublicOrigin(undefined, STORE_ORIGIN)).toBe(STORE_ORIGIN);
    expect(sanitizePublicOrigin('https://admin.elevateforhumanity.org/', STORE_ORIGIN)).toBe(
      'https://admin.elevateforhumanity.org',
    );
  });
});

describe('resolveLmsHost (siteUrls.app derivation)', () => {
  it('never returns an internal bind origin from env values', () => {
    expect(resolveLmsHost('https://0.0.0.0:3000')).toBe(CANONICAL_LMS_ORIGIN);
    expect(resolveLmsHost(undefined, 'http://localhost:3000')).toBe(CANONICAL_LMS_ORIGIN);
    expect(resolveLmsHost('https://0.0.0.0:3000', 'https://app.elevateforhumanity.org')).toBe(
      CANONICAL_LMS_ORIGIN,
    );
  });

  it('keeps the canonical and legacy mappings', () => {
    expect(resolveLmsHost()).toBe(CANONICAL_LMS_ORIGIN);
    expect(resolveLmsHost('https://app.elevateforhumanity.org')).toBe(CANONICAL_LMS_ORIGIN);
    expect(resolveLmsHost('https://lms.example.edu')).toBe('https://lms.example.edu');
  });

  it('siteUrls.app is a public origin in this environment', () => {
    expect(isInternalOrigin(siteUrls.app)).toBe(false);
    expect(siteUrls.app).not.toContain('0.0.0.0');
  });
});

describe('getPublicOrigin', () => {
  it('falls back to the canonical origin when the request origin is internal', () => {
    expect(getPublicOrigin(internalRequest(), STORE_ORIGIN)).toBe(STORE_ORIGIN);
    expect(getPublicOrigin(internalRequest(), siteUrls.app)).toBe(siteUrls.app);
  });

  it('prefers an allowlisted forwarded host (the surface the buyer is on)', () => {
    const req = internalRequest({ 'x-forwarded-host': 'store.elevateforhumanity.org' });
    expect(getPublicOrigin(req, STORE_ORIGIN)).toBe(STORE_ORIGIN);
    const lmsReq = internalRequest({ 'x-forwarded-host': 'lms.elevateforhumanity.org' });
    expect(getPublicOrigin(lmsReq, siteUrls.app)).toBe('https://lms.elevateforhumanity.org');
  });

  it('never trusts a forwarded host outside the canonical domain', () => {
    const req = internalRequest({ 'x-forwarded-host': 'evil.example.com' });
    expect(getPublicOrigin(req, STORE_ORIGIN)).toBe(STORE_ORIGIN);
  });

  it('uses a public request origin when one is present', () => {
    const req = new Request('https://store.elevateforhumanity.org/api/store/cart-checkout');
    expect(getPublicOrigin(req, STORE_ORIGIN)).toBe(STORE_ORIGIN);
  });

  it('never yields an internal origin for any request shape', () => {
    const shapes: Request[] = [
      internalRequest(),
      internalRequest({ 'x-forwarded-host': '0.0.0.0:3000' }),
      new Request('http://localhost:3000/api/auth/signout'),
      new Request('http://127.0.0.1:3000/'),
    ];
    for (const req of shapes) {
      for (const fallback of [STORE_ORIGIN, siteUrls.app, siteUrls.admin, siteUrls.site]) {
        const origin = getPublicOrigin(req, fallback);
        expect(isInternalOrigin(origin)).toBe(false);
        expect(origin).not.toMatch(/0\.0\.0\.0|localhost|127\.0\.0\.1/);
      }
    }
  });
});

describe('observed surfaces resolve to canonical origins', () => {
  it('store PayPal cancel URL (surface 1)', () => {
    const url = publicUrl(
      internalRequest(),
      '/store/cart?error=payment-cancelled',
      STORE_ORIGIN,
    );
    expect(url.toString()).toBe(
      'https://store.elevateforhumanity.org/store/cart?error=payment-cancelled',
    );
  });

  it('store PayPal return/confirmation URL (surface 1)', () => {
    const origin = getPublicOrigin(internalRequest(), STORE_ORIGIN);
    expect(`${origin}/store/checkout/confirmation?order_id=abc&paypal=return`).toBe(
      'https://store.elevateforhumanity.org/store/checkout/confirmation?order_id=abc&paypal=return',
    );
  });

  it('sign-out redirect (surface 2)', () => {
    const url = publicUrl(internalRequest(), '/', siteUrls.app);
    expect(url.origin).toBe(siteUrls.app);
    expect(url.toString()).not.toContain('0.0.0.0');
    const adminUrl = publicUrl(internalRequest(), '/login?signed_out=1', siteUrls.admin);
    expect(adminUrl.origin).toBe('https://admin.elevateforhumanity.org');
  });
});

describe('source contract: observed surfaces use the shared derivation', () => {
  const root = process.cwd();
  const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

  it('cart-checkout builds provider URLs from getPublicOrigin, not nextUrl.origin', () => {
    const src = read('apps/marketing/app/api/store/cart-checkout/route.ts');
    expect(src).toContain('getPublicOrigin');
    expect(src).not.toContain('${request.nextUrl.origin}');
    expect(src).not.toMatch(/new URL\([^)]*nextUrl\.origin\)/);
  });

  it('no sign-out route builds its redirect from request.url', () => {
    for (const rel of [
      'apps/marketing/app/api/auth/signout/route.ts',
      'apps/admin/app/api/auth/signout/route.ts',
      'apps/lms/app/api/auth/signout/route.ts',
    ]) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/new URL\([^)]*request\.url\)/);
    }
  });
});

describe('explicit isolated development service origins', () => {
  it('retains configured loopback destinations without trusting arbitrary request hosts', () => {
    vi.stubEnv('NODE_ENV', 'development');
    try {
      const local = 'http://localhost:3002';
      expect(configuredServiceOrigin('http://localhost:3000', STORE_ORIGIN)).toBe('http://localhost:3000');
      expect(publicUrl(new Request(local + '/workbooks/hvac'), '/login', local).origin).toBe(local);
      expect(getPublicOrigin(new Request('http://localhost:9999/'), local)).toBe(local);
      expect(configuredServiceOrigin('http://0.0.0.0:3000', STORE_ORIGIN)).toBe(STORE_ORIGIN);
      expect(getPublicOrigin(internalRequest(), STORE_ORIGIN)).toBe(STORE_ORIGIN);
    } finally { vi.unstubAllEnvs(); }
  });
  it('does not permit the development exception in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(configuredServiceOrigin('http://localhost:3002', STORE_ORIGIN)).toBe(STORE_ORIGIN);
      expect(publicUrl(new Request('http://localhost:3002/workbooks/hvac'), '/login', 'http://localhost:3002').origin)
        .toBe('https://www.elevateforhumanity.org');
    } finally { vi.unstubAllEnvs(); }
  });
});
