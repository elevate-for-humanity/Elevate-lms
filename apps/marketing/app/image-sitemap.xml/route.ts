import { STATIC_PROGRAM_MAP } from '@/data/programs';
import { loadPublishedProgramSlugs, NON_INDEXABLE_PROGRAM_PATHS } from '@/lib/programs/published-program-slugs';
import { getProgramHeroImage, getProgramImageAlt, PROGRAM_IMAGES } from '@/lib/images/programImages';
import pageImages from '@/lib/marketing/public-page-images.json';

export const dynamic = 'force-dynamic';
const origin = 'https://www.elevateforhumanity.org';
function escapeXml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
export async function GET() {
  const pages = new Map<string, { image: string; description: string }[]>();
  for (const page of pageImages)
    pages.set(page.path, [{ image: page.image, description: page.description }]);
  const publishedProgramSlugs = await loadPublishedProgramSlugs();
  // Iterate the published programs themselves, not the static data registry:
  // publication lives in the Supabase programs rows, and a published program
  // without an authored static file still has a page (and a canonical hero
  // image via getProgramHeroImage) that belongs in this index. The static
  // record only enriches the entry when one exists for the slug.
  for (const slug of publishedProgramSlugs) {
    if (NON_INDEXABLE_PROGRAM_PATHS.has(`/programs/${slug}`)) continue;
    const program = STATIC_PROGRAM_MAP.get(slug);
    const entry = PROGRAM_IMAGES[slug];
    const images = [...new Set([entry?.hero, entry?.card, program?.heroImage])]
      .filter((image): image is string => Boolean(image?.startsWith('/images/')));
    if (images.length === 0) images.push(getProgramHeroImage(slug));
    pages.set(
      `/programs/${slug}`,
      images.map((image) => ({
        image,
        description: entry?.alt ?? program?.heroImageAlt ?? getProgramImageAlt(slug),
      })),
    );
  }
  const entries = [...pages]
    .filter(([, images]) => images.length)
    .map(
      ([path, images]) =>
        `<url><loc>${escapeXml(new URL(path, origin).href)}</loc>${images.map((image) => `<image:image><image:loc>${escapeXml(new URL(image.image, origin).href)}</image:loc></image:image>`).join('')}</url>`,
    );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${entries.join('')}</urlset>`,
    {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    },
  );
}
