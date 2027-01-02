import { describe, expect, it, vi } from 'vitest';
import sitemap from '@/apps/marketing/app/sitemap';
import { GET as imageSitemap } from '@/apps/marketing/app/image-sitemap.xml/route';

const source = vi.hoisted(() => ({
  rows: [] as { slug: string }[],
  error: null as Error | null,
  filters: [] as [string, string, boolean | string][],
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'www.elevateforhumanity.org' }),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: (table: string) => {
      expect(table).toBe('programs');
      const query = {
        select: () => query,
        eq: (key: string, value: boolean) => {
          source.filters.push(['eq', key, value]);
          return query;
        },
        neq: async (key: string, value: string) => {
          source.filters.push(['neq', key, value]);
          return { data: source.rows, error: source.error };
        },
      };
      return query;
    },
  }),
}));
vi.mock('@/data/programs', () => ({
  STATIC_PROGRAM_MAP: new Map([
    ['bookkeeping', {}],
    ['commercial-cleaning', {}],
    ['ai-engineering', {}],
  ]),
}));
vi.mock('@/lib/images/programImages', () => ({
  PROGRAM_IMAGES: Object.fromEntries(
    ['bookkeeping', 'commercial-cleaning', 'ai-engineering'].map((slug) => [
      slug, { hero: '/images/training.webp', card: '/images/training.webp', alt: 'Training' },
    ]),
  ),
  // Mirror the real module's fallbacks for slugs with no curated entry.
  getProgramHeroImage: () => '/images/training-cohort.webp',
  getProgramImageAlt: (_slug: string, fallback = 'Career training at Elevate for Humanity') => fallback,
}));
vi.mock('@/lib/programs/host-shops', () => ({ getApprovedShops: async () => [] }));
vi.mock('@/content/blog/posts', () => ({ STATIC_POSTS: [] }));
vi.mock('@/lib/lms/api', () => ({ getDb: async () => { throw new Error('Blog unavailable'); } }));

describe('program publication in public sitemaps', () => {
  it('includes published program pages and leaves draft or absent pages out of both XML indexes', async () => {
    source.rows = [{ slug: 'bookkeeping' }];
    source.error = null;
    source.filters = [];
    const urls = (await sitemap()).map(({ url }) => new URL(url).pathname);
    const images = await (await imageSitemap()).text();
    // Compare page <loc> pathnames exactly, as with `urls` above: a raw
    // substring check for '/host-shops</loc>' also matches the required
    // '/partners/host-shops' entry and contradicts the assertion below.
    const imagePaths = [...images.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) =>
      new URL(match[1]).pathname,
    );

    expect(urls).toContain('/partners/host-shops');
    for (const path of ['/host-shops', '/programs/commercial-cleaning', '/programs/ai-engineering']) {
      expect(urls).not.toContain(path);
      expect(imagePaths).not.toContain(path);
    }
    expect(urls).toContain('/programs/bookkeeping');
    expect(images).toContain('/programs/bookkeeping</loc>');
    expect(source.filters).toEqual([
      ['eq', 'published', true], ['eq', 'is_active', true], ['neq', 'status', 'archived'],
      ['eq', 'published', true], ['eq', 'is_active', true], ['neq', 'status', 'archived'],
    ]);
  });

  it('includes AI Engineering in both indexes once it is published', async () => {
    source.error = null;
    source.rows = [{ slug: 'ai-engineering' }];
    const urls = (await sitemap()).map(({ url }) => new URL(url).pathname);
    const images = await (await imageSitemap()).text();
    expect(urls).toContain('/programs/ai-engineering');
    expect(images).toContain('/programs/ai-engineering</loc>');
    expect(urls).not.toContain('/programs/commercial-cleaning');
    expect(images).not.toContain('/programs/commercial-cleaning</loc>');
  });

  it('includes a published program that has no static data file in both indexes', async () => {
    source.error = null;
    source.rows = [{ slug: 'welding' }];
    const urls = (await sitemap()).map(({ url }) => new URL(url).pathname);
    const images = await (await imageSitemap()).text();
    expect(urls).toContain('/programs/welding');
    expect(images).toContain('/programs/welding</loc>');
    expect(urls).not.toContain('/programs/bookkeeping');
    expect(images).not.toContain('/programs/bookkeeping</loc>');
  });

  it('preserves canonical entries when publication cannot be verified', async () => {
    source.error = new Error('Publication state unavailable');
    source.rows = [{ slug: 'commercial-cleaning' }];
    const urls = (await sitemap()).map(({ url }) => new URL(url).pathname);
    const images = await (await imageSitemap()).text();

    expect(urls).toContain('/partners/host-shops');
    expect(urls).not.toContain('/programs/commercial-cleaning');
    expect(images).not.toContain('/programs/commercial-cleaning</loc>');
  });
});
