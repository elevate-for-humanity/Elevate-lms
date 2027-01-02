import { describe, expect, it } from 'vitest';
import {
  discoverSiteImport,
  importSitePages,
  normalizeImportUrl,
  slugForImportUrl,
  type ImportFetch,
} from '@/lib/website-builder/site-import';
import { assertSafePublicImportUrl } from '@/lib/websites/import-site-service';

const ORIGIN = 'https://source.example.com';
const PAGE_SLUGS = [
  '/', '/about', '/programs', '/program-alpha', '/program-beta', '/program-gamma',
  '/program-delta', '/program-epsilon', '/program-zeta', '/program-eta',
  '/program-theta', '/student-support', '/contact',
];

function pageHtml(slug: string): string {
  const title = slug === '/' ? 'Home' : slug.slice(1).replace(/-/g, ' ');
  const nav = PAGE_SLUGS.slice(0, 4).map((item) => `<a href="${item}">${item === '/' ? 'Home' : item.slice(1)}</a>`).join('');
  const links = PAGE_SLUGS.map((item) => `<a href="${item}">Go to ${item}</a>`).join('\n');
  return `<html><head><title>${title} | Source Org</title><meta name="description" content="Description for ${title}."></head>
  <body><header><nav>${nav}</nav></header>
  <main>
    <h1>${title} heading</h1>
    <p>Opening copy for ${title} that must survive import word for word.</p>
    <p><a href="/contact">Contact the team</a> for details about ${title}.</p>
    <img src="/images/${slug === '/' ? 'home' : slug.slice(1)}.jpg" alt="Photo for ${title}">
    <h2>Details about ${title}</h2>
    <p>Second section copy for ${title}.</p>
    <ul><li>First fact for ${title}</li><li>Second fact for ${title}</li></ul>
    ${links}
  </main><footer>Footer chrome that is not page content</footer></body></html>`;
}

function fakeFetch(pages: Map<string, string>): ImportFetch {
  return async (url: string) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/sitemap.xml') {
      const locs = [...pages.keys()].map((path) => `<url><loc>${ORIGIN}${path}</loc></url>`).join('')
        + `<url><loc>${ORIGIN}/about</loc></url>` // duplicate entry on purpose
        + `<url><loc>https://other.example.com/outside</loc></url>`; // out of scope
      return { ok: true, status: 200, contentType: 'text/xml', text: `<?xml version="1.0"?><urlset>${locs}</urlset>` };
    }
    const html = pages.get(parsed.pathname);
    if (!html) return { ok: false, status: 404, contentType: 'text/html', text: '' };
    return { ok: true, status: 200, contentType: 'text/html', text: html };
  };
}

const pages = new Map(PAGE_SLUGS.map((slug) => [slug === '/' ? '/' : slug, pageHtml(slug)]));
pages.set('/', pageHtml('/'));

describe('site import engine', () => {
  it('normalizes URLs for dedupe and maps scoped URLs to builder slugs', () => {
    expect(normalizeImportUrl('https://source.example.com/about/?x=1#top')).toBe('https://source.example.com/about');
    expect(normalizeImportUrl('javascript:alert(1)')).toBeNull();
    expect(slugForImportUrl('https://source.example.com/sites/acme/about', '/sites/acme')).toBe('/about');
    expect(slugForImportUrl('https://source.example.com/sites/acme', '/sites/acme')).toBe('/');
  });

  it('keeps the platform SSRF guard: private and loopback targets are rejected', () => {
    expect(() => assertSafePublicImportUrl(new URL('http://127.0.0.1/admin'))).toThrow(/Private or local/);
    expect(() => assertSafePublicImportUrl(new URL('http://192.168.1.10/'))).toThrow(/Private or local/);
    expect(() => assertSafePublicImportUrl(new URL('ftp://example.com/'))).toThrow(/http\/https/);
  });

  it('discovers a 13-page site once per page — none lost, none duplicated', async () => {
    const discovered = await discoverSiteImport(ORIGIN, { fetchImpl: fakeFetch(pages) });
    expect(discovered.pages).toHaveLength(13);
    expect(new Set(discovered.pages.map((page) => page.url)).size).toBe(13);
    expect(discovered.pages[0]?.url).toBe(`${ORIGIN}/`);
  });

  it('converts every page into the builder page model with content preserved', async () => {
    const result = await importSitePages(ORIGIN, { fetchImpl: fakeFetch(pages) });
    expect(result.pages).toHaveLength(13);
    expect(result.config.pages).toHaveLength(13);
    expect(result.config.pages?.map((page) => page.slug)).toEqual(PAGE_SLUGS);

    const bookkeeping = result.config.pages?.find((page) => page.slug === '/program-alpha');
    const allText = (bookkeeping?.sections || []).map((section) => JSON.stringify(section.content)).join('\n');
    expect(allText).toContain('Opening copy for program alpha that must survive import word for word.');
    expect(allText).toContain('Contact the team (/contact)');
    expect(allText).toContain('Second section copy for program alpha.');
    expect(allText).toContain('First fact for program alpha');
    expect(allText).toContain(`${ORIGIN}/images/program-alpha.jpg`);
    expect(allText).toContain('Photo for program alpha');

    const record = result.pages.find((page) => page.slug === '/program-alpha');
    expect(record?.sourceUrl).toBe(`${ORIGIN}/program-alpha`);
    expect(record?.imageCount).toBeGreaterThanOrEqual(1);
    expect(result.config.meta).toMatchObject({ source: 'site-import', sourcePageCount: 13, importedFrom: `${ORIGIN}/` });
    expect(result.config.meta?.importedPages).toHaveLength(13);
  });

  it('preserves navigation placement from the source nav', async () => {
    const result = await importSitePages(ORIGIN, { fetchImpl: fakeFetch(pages) });
    const about = result.config.pages?.find((page) => page.slug === '/about');
    const deep = result.config.pages?.find((page) => page.slug === '/program-theta');
    expect(about?.showInNavigation).toBe(true);
    expect(deep?.showInNavigation).toBe(false); // reachable by links, not in the source nav
    expect(result.config.navigation?.map((item) => item.href)).toEqual(['/', '/about', '/programs', '/program-alpha']);
  });

  it('preserves div-rendered copy and form fields as a contact_form section', async () => {
    const html = `<html><head><title>Contact | Source Org</title></head><body><main>
      <h1>Contact</h1>
      <div class="whitespace-pre-wrap">Copy rendered in a div, not a paragraph.</div>
      <form><h2>Send an inquiry</h2>
        <label>Your name *<input type="text" required></label>
        <label>Email address *<input type="email" required></label>
        <label>How can we help?<textarea name="message"></textarea></label>
      </form></main></body></html>`;
    const fetchImpl: ImportFetch = async (url: string) => new URL(url).pathname === '/sitemap.xml'
      ? { ok: false, status: 404, contentType: '', text: '' }
      : { ok: true, status: 200, contentType: 'text/html', text: html };
    const result = await importSitePages(`${ORIGIN}/contact`, { fetchImpl });
    const page = result.config.pages?.[0];
    const allText = (page?.sections || []).map((section) => JSON.stringify(section.content)).join('\n');
    expect(allText).toContain('Copy rendered in a div, not a paragraph.');
    const form = page?.sections.find((section) => section.type === 'contact_form');
    expect(form?.content.title).toBe('Send an inquiry');
    expect(form?.content.fields).toEqual([
      { name: 'your_name', type: 'text', label: 'Your name', required: true },
      { name: 'email_address', type: 'email', label: 'Email address', required: true },
      { name: 'message', type: 'textarea', label: 'How can we help?', required: false },
    ]);
  });

  it('scopes discovery to the start path prefix', async () => {
    const scoped = new Map<string, string>();
    for (const slug of ['/sites/acme', '/sites/acme/about', '/sites/acme/team']) {
      scoped.set(slug, pageHtml(slug.replace('/sites/acme', '') || '/').replaceAll('href="/', 'href="/sites/acme/').replaceAll('src="/images', 'src="/images'));
    }
    scoped.set('/other', pageHtml('/about'));
    scoped.set('/sites/acme', `${scoped.get('/sites/acme')}<a href="/sites/acme/team">Team</a>`);
    const fetchImpl: ImportFetch = async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/sitemap.xml') return { ok: false, status: 404, contentType: '', text: '' };
      const html = scoped.get(parsed.pathname);
      return html ? { ok: true, status: 200, contentType: 'text/html', text: html } : { ok: false, status: 404, contentType: 'text/html', text: '' };
    };
    const result = await importSitePages(`${ORIGIN}/sites/acme`, { fetchImpl });
    expect(result.config.pages?.map((page) => page.slug).sort()).toEqual(['/', '/about', '/team']);
  });
});
