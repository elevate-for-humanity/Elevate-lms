import type { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import CommerceCatalogClient from '@/components/store/CommerceCatalogClient';
import { COMMERCE_CATALOG, type CommerceCatalogItem } from '@/lib/store/commerce-catalog';
import { getCatalogProducts } from '@/lib/store/db';
import { workbookProducts } from '@/lib/store/workbook-products';

// Dec 7, 2026: this page was force-static over the hard-coded
// COMMERCE_CATALOG only, so store search could never find the DB products
// or the workbooks ("barber" returned 0 results while the Barbering
// workbook was on sale). It now server-renders the merged corpus — the
// curated catalog + the live DB products (the same table admin Store and
// checkout use) + the workbook products — refreshed on a short ISR window.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Software, Apps & Add-Ons | Elevate Store',
  description:
    'Search Elevate software, Website Builder, AI assistants, LMS tools, testing, workforce, apprenticeship, government-contracting, grants, operations, and enterprise products.',
  keywords: [
    'workforce software',
    'website builder',
    'AI assistants',
    'LMS',
    'course builder',
    'testing center software',
    'apprenticeship software',
    'workforce development software',
    'SAM.gov manager',
    'grant management software',
  ],
  alternates: {
    canonical: 'https://store.elevateforhumanity.org/store/apps',
  },
  openGraph: {
    title: 'Software, Apps & Add-Ons | Elevate Store',
    description:
      'Search the Elevate commerce catalog across platform plans, apps, AI, education, workforce, operations, and enterprise tools.',
    url: 'https://store.elevateforhumanity.org/store/apps',
    type: 'website',
  },
};

export default async function AppsPage() {
  const dbProducts = await getCatalogProducts().catch(() => []);
  const knownIds = new Set(COMMERCE_CATALOG.map((item) => item.id));
  const dbItems: CommerceCatalogItem[] = dbProducts
    .filter((product) => !knownIds.has(product.slug))
    .map((product) => {
      const priced = product.price > 0;
      return {
        id: product.slug,
        name: product.name,
        description: product.description || '',
        category: 'education' as const,
        href: priced
          ? `/store/cart?add=${product.slug}`
          : `/contact?subject=${encodeURIComponent(product.name)}`,
        priceLabel: priced
          ? `$${(product.price / 100).toFixed(2)}${product.billingType === 'subscription' ? '/mo' : ''}`
          : 'Contact us for pricing',
        billingType: product.billingType === 'subscription' ? ('subscription' as const) : ('license' as const),
        status: priced ? ('sellable' as const) : ('preview' as const),
        keywords: [product.slug, product.name.toLowerCase()],
        proofFeatureKeys: [],
      };
    });
  const workbookItems: CommerceCatalogItem[] = workbookProducts
    .filter((book) => !knownIds.has(book.slug))
    .map((book) => ({
      id: book.slug,
      name: book.name,
      description: book.description,
      category: 'education' as const,
      href: '/store/workbooks',
      priceLabel: `$${book.price.toFixed(2)}`,
      billingType: 'license' as const,
      status: 'sellable' as const,
      keywords: [book.slug, book.subject.toLowerCase(), 'workbook', book.name.toLowerCase()],
      proofFeatureKeys: [],
    }));
  // Dedupe across all three sources by slug and by normalized name: the
  // same workbook exists in the DB catalog and the static workbook list
  // (and curated entries can repeat a DB product under another id), which
  // inflated the result count with duplicate listings.
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const items = [...COMMERCE_CATALOG, ...dbItems, ...workbookItems].filter((item) => {
    const nameKey = item.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (seenIds.has(item.id) || seenNames.has(nameKey)) return false;
    seenIds.add(item.id);
    seenNames.add(nameKey);
    return true;
  });
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-4">
        <Breadcrumbs items={[{ label: 'Store', href: '/store' }, { label: 'Software & Apps' }]} />
      </div>

      <section className="border-y border-slate-200 bg-white px-4 py-14">
        <div className="mx-auto max-w-5xl text-center">
          <p className="mb-3 text-sm font-bold uppercase tracking-widest text-brand-red-700">Elevate Store</p>
          <h1 className="text-4xl font-black text-slate-900 md:text-5xl">Search the Full Platform Catalog</h1>
          <p className="mx-auto mt-5 max-w-3xl text-lg leading-8 text-slate-600">
            Find platform plans, standalone apps, add-ons, AI tools, education technology, workforce modules,
            operations tools, and enterprise licensing from one authoritative catalog.
          </p>
        </div>
      </section>

      <section className="px-4 py-12">
        <div className="mx-auto max-w-7xl">
          <CommerceCatalogClient items={items} />
        </div>
      </section>
    </main>
  );
}
