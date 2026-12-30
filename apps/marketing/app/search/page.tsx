import { Metadata } from 'next';
import Link from 'next/link';
import { PUBLIC_ROUTE_REGISTRY, type PublicRouteDefinition } from '@/lib/navigation/public-route-registry';

export const metadata: Metadata = {
  title: 'Search | Elevate for Humanity',
  description: 'Search programs, funding, testing, the store, and the Invicta AI coding studio across the Elevate for Humanity site.',
};

/**
 * Site search (rebuilt Dec 30, 2026 — fix program MK-03). The old page
 * ignored the `q` the header search button sends and rendered a static
 * stub with a Contact button, so every site search dead-ended. Search now
 * runs server-side over the public route registry — the same single
 * source of truth that drives the sitemap — so every public page,
 * including Invicta at /apps/invicta, is findable the day it is
 * registered, and nothing can drift out of the index.
 */
function score(route: PublicRouteDefinition, terms: string[]): number {
  const label = route.label.toLowerCase();
  const path = route.path.toLowerCase();
  const category = route.category.toLowerCase();
  let value = 0;
  for (const term of terms) {
    if (label === term) value += 100;
    else if (label.startsWith(term)) value += 40;
    else if (label.includes(term)) value += 25;
    if (path.includes(term)) value += 15;
    if (category.includes(term)) value += 5;
  }
  return value;
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = Array.isArray(params.q) ? params.q[0] : params.q;
  const query = (raw || '').trim();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = terms.length
    ? PUBLIC_ROUTE_REGISTRY
        .map((route) => ({ route, value: score(route, terms) }))
        .filter((entry) => entry.value > 0)
        .sort((a, b) => b.value - a.value || b.route.priority - a.route.priority)
        .slice(0, 40)
        .map((entry) => entry.route)
    : [];
  const categories = [...new Set(PUBLIC_ROUTE_REGISTRY.map((route) => route.category))].sort();

  return (
    <div className="min-h-screen bg-slate-50">
      <section className="bg-gradient-to-br from-brand-blue-700 to-brand-blue-900 py-16 text-white">
        <div className="mx-auto max-w-7xl px-4">
          <h1 className="text-3xl font-bold">Search</h1>
          <p className="mt-2 text-blue-200">Programs, funding, testing, the store, and Invicta — everything on the site.</p>
          <form method="get" action="/search" className="mt-6 flex max-w-2xl gap-3">
            <label htmlFor="site-search-q" className="sr-only">Search the site</label>
            <input
              id="site-search-q"
              name="q"
              type="search"
              defaultValue={query}
              placeholder="Try “CNA”, “funding”, or “Invicta”"
              className="min-h-12 flex-1 rounded-lg border border-blue-300 px-4 py-3 text-slate-900"
            />
            <button type="submit" className="min-h-12 rounded-lg bg-white px-6 py-3 font-bold text-brand-blue-800 hover:bg-blue-50">
              Search
            </button>
          </form>
        </div>
      </section>
      <section className="py-12">
        <div className="mx-auto max-w-4xl px-4">
          {terms.length === 0 ? (
            <>
              <h2 className="text-xl font-bold text-slate-900">Browse by category</h2>
              <div className="mt-6 space-y-8">
                {categories.map((category) => (
                  <div key={category}>
                    <h3 className="text-sm font-bold uppercase tracking-widest text-slate-500">{category}</h3>
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                      {PUBLIC_ROUTE_REGISTRY.filter((route) => route.category === category)
                        .sort((a, b) => b.priority - a.priority)
                        .slice(0, 12)
                        .map((route) => (
                          <li key={route.path}>
                            <Link href={route.path} className="block rounded-lg border border-slate-200 bg-white px-4 py-3 font-semibold text-brand-blue-800 hover:border-brand-blue-400">
                              {route.label}
                            </Link>
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          ) : results.length === 0 ? (
            <div className="text-center">
              <h2 className="text-xl font-bold text-slate-900">No pages matched “{query}”.</h2>
              <p className="mt-3 text-slate-600">
                Try a program name (CNA, barber, HVAC), “funding”, “testing”, or “Invicta” — or{' '}
                <Link href="/contact" className="font-semibold text-brand-blue-700 underline">contact us</Link>{' '}
                and we will point you to the right page.
              </p>
            </div>
          ) : (
            <>
              <h2 className="text-xl font-bold text-slate-900">
                {results.length} result{results.length === 1 ? '' : 's'} for “{query}”
              </h2>
              <ul className="mt-6 space-y-3">
                {results.map((route) => (
                  <li key={route.path}>
                    <Link href={route.path} className="block rounded-lg border border-slate-200 bg-white px-5 py-4 hover:border-brand-blue-400">
                      <span className="font-bold text-brand-blue-800">{route.label}</span>
                      <span className="mt-1 block text-sm text-slate-500">{route.category} · {route.path}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
