import assert from 'node:assert/strict';
import { createPublicClient } from '@/lib/supabase/public';
import { STATIC_PROGRAM_MAP } from '@/data/programs';
import {
  NON_INDEXABLE_PROGRAM_PATHS,
  readPublishedProgramSlugs,
} from '@/lib/programs/published-program-slugs';

const origin = 'https://www.elevateforhumanity.org';
const endpoints = ['/sitemap.xml', '/image-sitemap.xml'];
const knownPublished = 'hvac-technician';
const hostShops = '/partners/host-shops';

const platformHostProofs = new Map<string, Promise<boolean>>();

function hostServesPlatform(host: string): Promise<boolean> {
  if (host === 'elevateforhumanity.org' || host.endsWith('.elevateforhumanity.org')) {
    return Promise.resolve(true);
  }
  if (!platformHostProofs.has(host)) {
    platformHostProofs.set(
      host,
      (async () => {
        try {
          const response = await fetch(`https://${host}/robots.txt`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(20_000),
          });
          if (response.status !== 200) return false;
          return (await response.text()).includes(`Sitemap: ${origin}/sitemap.xml`);
        } catch {
          return false;
        }
      })(),
    );
  }
  return platformHostProofs.get(host)!;
}

async function readSitemap(endpoint: string) {
  const response = await fetch(new URL(endpoint, origin), {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 200, endpoint);
  assert.match(response.headers.get('content-type') ?? '', /(?:application|text)\/xml/i, endpoint);
  const xml = await response.text();
  assert.match(xml, /<urlset\b/, endpoint);
  assert.match(xml, /<\/urlset>\s*$/, endpoint);
  const paths = new Set<string>();
  for (const [, entry] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = entry.match(/<loc>([^<]+)<\/loc>/)?.[1];
    assert.ok(loc, `${endpoint}: URL entry has no location`);
    const url = new URL(loc.replaceAll('&amp;', '&'));
    if (url.origin !== origin) {
      // Tenant sites are first-class sitemap citizens on their own custom
      // domains (owner ruling, Dec 24, 2026), so a foreign origin is not
      // automatically wrong — but the host must be one the platform
      // actually serves, proven by the platform robots.txt it returns.
      assert.ok(
        await hostServesPlatform(url.host),
        `${endpoint}: URL on a host the platform does not serve: ${loc}`,
      );
      continue;
    }
    paths.add(url.pathname);
  }
  return paths;
}

async function verify() {
  const published = await readPublishedProgramSlugs();
  assert.ok(published.has(knownPublished), 'Public Supabase query cannot see published HVAC');
  // A course can move from draft to open enrollment without a code release.
  // Independently check the catalog against active rows before verifying both XML files.
  const { data, error, count } = await createPublicClient()
    .from('programs')
    .select('slug', { count: 'exact' })
    .eq('is_active', true)
    .eq('published', true)
    .eq('status', 'active');
  if (error || !data || count !== data.length) throw new Error('Unable to verify the complete active catalog');
  assert.deepEqual(published, new Set(data.map((row) => row.slug)), 'Published and active program sets differ');

  const programPaths = [...STATIC_PROGRAM_MAP.keys()].map((slug) => `/programs/${slug}`);
  const expected = programPaths.filter((path) =>
    !NON_INDEXABLE_PROGRAM_PATHS.has(path) && published.has(path.slice('/programs/'.length)),
  );
  assert.ok(expected.includes(`/programs/${knownPublished}`), 'Published HVAC is missing from the public route catalog');

  const sitemaps = await Promise.allSettled(endpoints.map(async (endpoint) => {
    const paths = await readSitemap(endpoint);
    const missing = [...expected, hostShops].filter((path) => !paths.has(path));
    const disallowed = new Set([
      ...programPaths.filter((path) => !expected.includes(path)),
      '/host-shops',
    ]);
    const unexpected = [...disallowed].filter((path) => paths.has(path));
    assert.ok(
      missing.length === 0 && unexpected.length === 0,
      `${endpoint}: missing [${missing.join(', ')}]; unexpected [${unexpected.join(', ')}]`,
    );
    console.log(`${endpoint}: verified ${expected.length} published program paths and the canonical Host Shops page`);
  }));
  const failures = sitemaps.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
  if (failures.length) throw new AggregateError(failures, 'Live sitemap verification failed');
}

void verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
