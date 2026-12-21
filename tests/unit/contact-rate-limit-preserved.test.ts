import { afterEach, describe, expect, it } from 'vitest';
import { applyRateLimit } from '@/lib/api/withRateLimit';

// Companion to application-flow-no-rate-limit.test.ts: removing the limiter
// from the student application flow (Dec 14 2026) must not change limiting
// anywhere else. These tests exercise the REAL limiter through its bounded
// in-memory fallback (no Redis configured), with a distinct visitor IP per
// test so the shared in-process buckets never bleed across cases.
const originalNodeEnv = process.env.NODE_ENV;
const originalUpstashUrl = process.env.UPSTASH_REDIS_REST_URL;
const originalUpstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const originalRedisUrl = process.env.REDIS_URL;

function withoutRedis() {
  process.env.NODE_ENV = 'production';
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.REDIS_URL;
}

const requestFrom = (path: string, ip: string) =>
  new Request(`https://www.elevateforhumanity.org${path}`, {
    headers: { 'x-forwarded-for': ip },
  });

describe('rate limiting outside the application flow is unchanged', () => {
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalUpstashUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = originalUpstashUrl;
    if (originalUpstashToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = originalUpstashToken;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  });

  it('keeps the contact tier a single shared 3-per-minute bucket across endpoints', async () => {
    withoutRedis();
    const ip = '198.51.100.201';

    expect(await applyRateLimit(requestFrom('/api/contact', ip), 'contact')).toBeNull();
    expect(await applyRateLimit(requestFrom('/api/contact', ip), 'contact')).toBeNull();
    // A different contact-tier endpoint draws from the SAME bucket.
    expect(await applyRateLimit(requestFrom('/api/employer/apply', ip), 'contact')).toBeNull();

    const fourth = await applyRateLimit(requestFrom('/api/contact', ip), 'contact');
    expect(fourth?.status).toBe(429);
    expect(await fourth?.json()).toEqual({
      error: 'Too many requests. Please try again later.',
    });
    expect(fourth?.headers.get('X-RateLimit-Limit')).toBe('3');
    expect(Number(fourth?.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
  });

  it('still floods out a limited endpoint: every request past the budget is a 429', async () => {
    withoutRedis();
    const ip = '198.51.100.202';

    const results = [];
    for (let i = 0; i < 10; i += 1) {
      results.push(await applyRateLimit(requestFrom('/api/contact', ip), 'contact'));
    }
    expect(results.slice(0, 3)).toEqual([null, null, null]);
    for (const blocked of results.slice(3)) {
      expect(blocked?.status).toBe(429);
    }
  });

  it('preserves the /api/inquiry strict-to-contact remap', async () => {
    withoutRedis();
    const ip = '198.51.100.203';

    // Spend the shared contact budget through the inquiry path itself.
    for (let i = 0; i < 3; i += 1) {
      expect(await applyRateLimit(requestFrom('/api/inquiry', ip), 'contact')).toBeNull();
    }
    // The route calls with tier 'strict'; the remap must land it in the
    // already-exhausted contact bucket rather than a fresh strict bucket.
    const remapped = await applyRateLimit(requestFrom('/api/inquiry', ip), 'strict');
    expect(remapped?.status).toBe(429);
  });

  it('keeps the strict tier limiting on non-remapped paths', async () => {
    withoutRedis();
    const ip = '198.51.100.204';

    for (let i = 0; i < 3; i += 1) {
      expect(
        await applyRateLimit(requestFrom('/api/admin/dev-studio/chat', ip), 'strict'),
      ).toBeNull();
    }
    const fourth = await applyRateLimit(requestFrom('/api/admin/dev-studio/chat', ip), 'strict');
    expect(fourth?.status).toBe(429);
  });
});
