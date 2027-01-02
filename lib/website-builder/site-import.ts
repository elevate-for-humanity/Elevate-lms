import * as cheerio from 'cheerio';
import { assertSafePublicImportUrl } from '@/lib/websites/import-site-service';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';

/**
 * Site import engine (owner order, Jan 1, 2027 — corrective audit P3).
 *
 * The older URL importer (lib/websites/import-site-service) fetches a fixed
 * handful of guessed paths and asks an AI to rewrite the site into a single
 * homepage config: pages are collapsed, copy is summarized, and no page
 * records survive. This engine is the preservation path:
 *
 * - Discovery walks the source the way a reader does — the site's own
 *   sitemap plus a breadth-first follow of its own links — scoped to the
 *   start URL's origin and path prefix, deduplicated by normalized URL.
 * - Every discovered page becomes one TenantSitePage in the builder's
 *   page/section model (site_config.pages), in discovery order, with its
 *   own slug, title, SEO fields, and navigation placement taken from the
 *   source's own navigation.
 * - Content conversion is mechanical, never generative: headings,
 *   paragraphs, list items, blockquotes, links (label + target) and
 *   images (source + alt text) are carried over in document order. Copy
 *   is not summarized, rewritten, or dropped; long pages are chunked
 *   across sections so the builder's per-section limits lose nothing.
 * - One import record per source page is returned and stored in
 *   config.meta.importedPages, so a 13-page source yields 13 records
 *   that can be reconciled against the draft page by page.
 *
 * Fetching reuses the platform's existing SSRF guard
 * (assertSafePublicImportUrl): only public http/https targets, no
 * private/loopback/link-local hosts, and every followed URL is checked
 * again and must stay on the start origin.
 */

export const SITE_IMPORT_MAX_PAGES = 24; // the builder's page model cap (sanitizePages)
export const SITE_IMPORT_MAX_HTML_BYTES = 2_000_000;
const FETCH_TIMEOUT_MS = 15_000;
const SECTION_TEXT_CHUNK = 6_000; // under sanitizeSection's 8,000-char string cap

export type ImportFetchResponse = { ok: boolean; status: number; contentType: string; text: string };
export type ImportFetch = (url: string) => Promise<ImportFetchResponse>;

export const defaultImportFetch: ImportFetch = async (url: string) => {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ElevateWebsiteImporter/1.0)' },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = (await response.text()).slice(0, SITE_IMPORT_MAX_HTML_BYTES);
  return { ok: response.ok, status: response.status, contentType: response.headers.get('content-type') || '', text };
};

export type ImportedPageRecord = {
  sourceUrl: string;
  slug: string;
  title: string;
  navLabel: string | null;
  showInNavigation: boolean;
  sectionCount: number;
  imageCount: number;
  linkCount: number;
  textLength: number;
};

export type SiteImportResult = {
  sourceUrl: string;
  siteName: string;
  config: TenantSiteConfig;
  pages: ImportedPageRecord[];
  discoveredUrlCount: number;
  discoveryTruncated: boolean;
};

/** Canonical form used for dedupe: no query, no fragment, no trailing slash. */
export function normalizeImportUrl(raw: string, base?: string): string | null {
  try {
    const url = base ? new URL(raw, base) : new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    url.search = '';
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch {
    return null;
  }
}

function scopePrefixOf(start: URL): string {
  return start.pathname.replace(/\/+$/, '');
}

function inScope(url: URL, origin: string, scopePrefix: string): boolean {
  if (url.origin !== origin) return false;
  if (!scopePrefix) return true;
  return url.pathname === scopePrefix || url.pathname.startsWith(`${scopePrefix}/`);
}

/** Builder slug for a source URL, relative to the import scope prefix. */
export function slugForImportUrl(rawUrl: string, scopePrefix: string): string {
  const url = new URL(rawUrl);
  let path = url.pathname;
  if (scopePrefix && (path === scopePrefix || path.startsWith(`${scopePrefix}/`))) {
    path = path.slice(scopePrefix.length) || '/';
  }
  return normalizePageSlug(path);
}

function pageIdForSlug(slug: string): string {
  const key = slug === '/' ? 'home' : slug.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase();
  return `imported_${key || 'page'}`;
}

type DiscoveredPage = { url: string; html: string };

async function fetchChecked(fetchImpl: ImportFetch, url: string): Promise<ImportFetchResponse | null> {
  const parsed = new URL(url);
  assertSafePublicImportUrl(parsed);
  try {
    const response = await fetchImpl(parsed.href);
    if (!response.ok) return null;
    return response;
  } catch {
    return null;
  }
}

async function sitemapUrls(fetchImpl: ImportFetch, start: URL, scopePrefix: string, seen: Set<string>, depth: number): Promise<string[]> {
  if (depth > 2) return [];
  const sitemapUrl = depth === 0 ? new URL('/sitemap.xml', start.origin).href : start.href;
  const response = await fetchChecked(fetchImpl, sitemapUrl).catch(() => null);
  if (!response || !/xml/.test(response.contentType) && !response.text.includes('<loc>')) return [];
  const locs = [...response.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) => match[1] as string);
  const pages: string[] = [];
  for (const loc of locs.slice(0, 60)) {
    const normalized = normalizeImportUrl(loc);
    if (!normalized) continue;
    const parsed = new URL(normalized);
    if (/sitemap[^/]*\.xml$/i.test(parsed.pathname)) {
      if (!seen.has(normalized)) {
        seen.add(normalized);
        pages.push(...await sitemapUrls(fetchImpl, parsed, scopePrefix, seen, depth + 1));
      }
      continue;
    }
    if (inScope(parsed, start.origin, scopePrefix)) pages.push(normalized);
  }
  return pages;
}

/**
 * Discover every page of the source: sitemap entries plus a breadth-first
 * walk of the site's own links, deduplicated, start page first.
 */
export async function discoverSiteImport(
  rawStartUrl: string,
  options: { fetchImpl?: ImportFetch; maxPages?: number } = {},
): Promise<{ start: URL; scopePrefix: string; pages: DiscoveredPage[]; discoveredUrlCount: number; truncated: boolean }> {
  const fetchImpl = options.fetchImpl || defaultImportFetch;
  const maxPages = Math.min(options.maxPages || SITE_IMPORT_MAX_PAGES, SITE_IMPORT_MAX_PAGES);
  const startNormalized = normalizeImportUrl(rawStartUrl);
  if (!startNormalized) throw new Error('A valid public website URL is required for import');
  const start = new URL(startNormalized);
  assertSafePublicImportUrl(start);
  const scopePrefix = scopePrefixOf(start);

  const queue: string[] = [startNormalized];
  const queued = new Set(queue);
  for (const url of await sitemapUrls(fetchImpl, start, scopePrefix, new Set(), 0)) {
    if (!queued.has(url)) { queued.add(url); queue.push(url); }
  }

  const pages: DiscoveredPage[] = [];
  let truncated = false;
  while (queue.length) {
    const url = queue.shift() as string;
    if (pages.length >= maxPages) { truncated = true; break; }
    const response = await fetchChecked(fetchImpl, url);
    if (!response || (response.contentType && !response.contentType.includes('text/html'))) continue;
    pages.push({ url, html: response.text });
    const $ = cheerio.load(response.text);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      const normalized = normalizeImportUrl(href, url);
      if (!normalized) return;
      const parsed = new URL(normalized);
      if (!inScope(parsed, start.origin, scopePrefix) || queued.has(normalized)) return;
      queued.add(normalized);
      queue.push(normalized);
    });
    if (pages.length >= maxPages && queue.length) truncated = true;
  }
  if (!pages.length) throw new Error(`No importable HTML pages were found at ${startNormalized}`);
  return { start, scopePrefix, pages, discoveredUrlCount: queued.size, truncated };
}

type ImportedFormField = { name: string; type: string; label: string; required: boolean; options?: string[] };

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'link'; label: string; href: string }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'form'; title: string; fields: ImportedFormField[] };

function mappedHref(rawHref: string, pageUrl: string, origin: string, scopePrefix: string): string | null {
  const href = rawHref.trim();
  if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return null;
  if (/^(mailto|tel):/i.test(href)) return href;
  const normalized = normalizeImportUrl(href, pageUrl);
  if (!normalized) return null;
  const parsed = new URL(normalized);
  if (parsed.origin === origin && inScope(parsed, origin, scopePrefix)) return slugForImportUrl(normalized, scopePrefix);
  // External targets are preserved exactly as the source published them,
  // query string included — only internal page identity is normalized.
  try { return new URL(href, pageUrl).href; } catch { return parsed.href; }
}

/** Visible text of a node with link targets preserved inline as "label (target)". */
function nodeText($: cheerio.CheerioAPI, node: any, pageUrl: string, origin: string, scopePrefix: string): string {
  let out = '';
  const walk = (el: any) => {
    const item = $(el);
    const tag = (item.prop('tagName') as string | undefined)?.toLowerCase();
    if (tag === 'a') {
      const label = item.text().replace(/\s+/g, ' ').trim();
      const target = item.attr('href') ? mappedHref(item.attr('href') as string, pageUrl, origin, scopePrefix) : null;
      if (label && target && target !== label) out += `${label} (${target})`;
      else if (label) out += label;
      return;
    }
    if (tag === 'br') { out += '\n'; return; }
    item.contents().each((_, child) => {
      if (child.type === 'text') out += child.data || '';
      else if (child.type === 'tag') walk(child);
    });
  };
  walk(node);
  return out.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

function imageSrc($: cheerio.CheerioAPI, el: any, pageUrl: string): string | null {
  const node = $(el);
  const raw = node.attr('src') || node.attr('data-src') || node.attr('data-original')
    || (node.attr('srcset') || '').split(',').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean).at(-1);
  if (!raw || raw.startsWith('data:')) return null;
  try {
    const url = new URL(raw, pageUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (/favicon|sprite|spacer|1x1|pixel/i.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function extractBlocks($: cheerio.CheerioAPI, pageUrl: string, origin: string, scopePrefix: string): Block[] {
  const root = $('main').first().length ? $('main').first() : $('body').first();
  root.find('script, style, noscript, svg, iframe, header, footer, nav').remove();
  const blocks: Block[] = [];
  const seenImages = new Set<string>();
  root.find('h1, h2, h3, p, li, blockquote, div, img, a, form').each((_, el) => {
    const node = $(el);
    const tag = (node.prop('tagName') as string).toLowerCase();
    if (tag === 'form') {
      const fields: ImportedFormField[] = [];
      node.find('input, select, textarea').each((_, fieldEl) => {
        const field = $(fieldEl);
        const fieldTag = (field.prop('tagName') as string).toLowerCase();
        const type = fieldTag === 'input' ? (field.attr('type') || 'text').toLowerCase() : fieldTag;
        if (['hidden', 'submit', 'button', 'file'].includes(type)) return;
        const id = field.attr('id') || '';
        // Label text without the field's own rendered values (a wrapping
        // <label> around a <select> would otherwise swallow its options).
        const cleanLabel = (raw: string) => raw.replace(/\s+/g, ' ').trim().replace(/\s*\*$/, '');
        const labelElement = (id ? node.find(`label[for="${id}"]`).first() : field.closest('label'));
        const labelClone = labelElement.clone();
        labelClone.find('select, textarea, input').remove();
        const labelText = cleanLabel(labelClone.text())
          || cleanLabel(field.attr('placeholder') || field.attr('aria-label') || '');
        const name = field.attr('name') || id || labelText.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!name) return;
        const options = fieldTag === 'select'
          ? field.find('option').map((_, option) => $(option).text().replace(/\s+/g, ' ').trim()).get().filter(Boolean)
          : undefined;
        fields.push({
          name, type,
          label: labelText || name,
          required: field.attr('required') !== undefined || field.attr('aria-required') === 'true' || /\*\s*$/.test(labelElement.text().replace(/\s+/g, ' ').trim()),
          ...(options?.length ? { options } : {}),
        });
      });
      const formTitle = node.find('h1, h2, h3, legend').first().text().replace(/\s+/g, ' ').trim()
        || node.attr('aria-label') || 'Contact form';
      if (fields.length) blocks.push({ kind: 'form', title: formTitle, fields });
      return;
    }
    if (node.closest('form').length) return; // form internals are read as one form block
    if (tag === 'img') {
      const src = imageSrc($, el, pageUrl);
      if (src && !seenImages.has(src)) {
        seenImages.add(src);
        blocks.push({ kind: 'image', src, alt: (node.attr('alt') || '').trim() });
      }
      return;
    }
    if (tag === 'a') {
      // Standalone links only: links inside text blocks are already inlined.
      if (node.closest('p, li, h1, h2, h3, blockquote').length) return;
      const label = node.text().replace(/\s+/g, ' ').trim();
      const href = node.attr('href') ? mappedHref(node.attr('href') as string, pageUrl, origin, scopePrefix) : null;
      if (label && href && !node.find('img').length) blocks.push({ kind: 'link', label, href });
      return;
    }
    if (tag === 'div') {
      // Many renderers put body copy in a styled <div> rather than a <p>.
      // A div is a text block only when it is a leaf: no block-level
      // children of its own (containers are read through their children).
      if (node.find('h1, h2, h3, p, li, blockquote, div, img, section, article, ul, ol, table').length) return;
      // A div that only wraps one link is read as that link, not as copy.
      const anchors = node.find('a');
      if (anchors.length && node.text().replace(/\s+/g, ' ').trim() === anchors.first().text().replace(/\s+/g, ' ').trim()) return;
      if (node.parent().closest('p, li, blockquote').length) return;
      const text = nodeText($, el, pageUrl, origin, scopePrefix);
      if (text) blocks.push({ kind: 'text', text });
      return;
    }
    // Text blocks nested inside another captured text block are read once, at the outer level.
    if (node.parent().closest('p, li, blockquote').length) return;
    const text = nodeText($, el, pageUrl, origin, scopePrefix);
    if (!text) return;
    if (tag.startsWith('h')) blocks.push({ kind: 'heading', level: Number(tag.slice(1)) || 2, text });
    else blocks.push({ kind: 'text', text: tag === 'li' ? `• ${text}` : text });
  });
  return blocks;
}

function extractNavigation($: cheerio.CheerioAPI, pageUrl: string, origin: string, scopePrefix: string): Array<{ label: string; slug: string }> {
  // Two tiers: links inside a <nav> element are the site's navigation;
  // other header links (the logo, a header call-to-action) only fill gaps.
  // Within a tier the shortest label for a slug wins — a logo's brand text
  // linked to the home page is not the home page's nav label.
  const tiers: Array<Map<string, string>> = [new Map(), new Map()];
  const collect = (tier: number, el: any) => {
    const label = $(el).text().replace(/\s+/g, ' ').trim();
    const href = $(el).attr('href');
    if (!label || label.length > 60 || !href) return;
    const target = mappedHref(href, pageUrl, origin, scopePrefix);
    if (!target || !target.startsWith('/')) return;
    const existing = tiers[tier]?.get(target);
    if (!existing || label.length < existing.length) tiers[tier]?.set(target, label);
  };
  $('nav a').each((_, el) => collect(0, el));
  $('header a').each((_, el) => collect(1, el));
  const bySlug = new Map<string, string>();
  for (const tier of tiers) for (const [slug, label] of tier) if (!bySlug.has(slug)) bySlug.set(slug, label);
  return [...bySlug.entries()].map(([slug, label]) => ({ label, slug })).slice(0, 24);
}

/** The brand text a site's own header logo carries, when it links home. */
function extractLogoText($: cheerio.CheerioAPI, pageUrl: string, origin: string, scopePrefix: string): string {
  let logoText = '';
  $('header a').each((_, el) => {
    if (logoText) return;
    // A logo link stands outside the <nav>; a nav's "Home" link is not a brand.
    if ($(el).closest('nav').length) return;
    const href = $(el).attr('href');
    if (!href) return;
    const target = mappedHref(href, pageUrl, origin, scopePrefix);
    if (target !== '/') return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const alt = $(el).find('img').first().attr('alt')?.trim();
    if (text && text.length <= 80) logoText = text;
    else if (alt) logoText = alt;
  });
  return logoText;
}

function chunkText(text: string): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > SECTION_TEXT_CHUNK) {
    let cut = rest.lastIndexOf('\n\n', SECTION_TEXT_CHUNK);
    if (cut < SECTION_TEXT_CHUNK / 2) cut = rest.lastIndexOf(' ', SECTION_TEXT_CHUNK);
    if (cut < SECTION_TEXT_CHUNK / 2) cut = SECTION_TEXT_CHUNK;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function convertImportedPage(
  html: string,
  pageUrl: string,
  context: { origin: string; scopePrefix: string; navigation: Array<{ label: string; slug: string }> },
): { page: TenantSitePage; record: ImportedPageRecord } {
  const $ = cheerio.load(html);
  const slug = slugForImportUrl(pageUrl, context.scopePrefix);
  const docTitle = $('title').first().text().replace(/\s+/g, ' ').trim();
  const description = $('meta[name="description"]').attr('content')?.trim()
    || $('meta[property="og:description"]').attr('content')?.trim() || '';
  const blocks = extractBlocks($, pageUrl, context.origin, context.scopePrefix);

  const sections: TenantSiteSection[] = [];
  let sectionIndex = 0;
  const nextId = () => `import_${pageIdForSlug(slug).replace(/^imported_/, '')}_${++sectionIndex}`;
  let imageCount = 0;
  let linkCount = 0;
  let textLength = 0;

  const firstHeadingIndex = blocks.findIndex((block) => block.kind === 'heading' && block.level === 1);
  const h1 = firstHeadingIndex >= 0 ? (blocks[firstHeadingIndex] as Extract<Block, { kind: 'heading' }>) : null;
  // The page title is the document's own title (its first segment); the H1
  // is the page's headline and is preserved in the hero section, not
  // substituted for the title.
  const title = docTitle.split('|')[0]?.trim() || h1?.text || (slug === '/' ? 'Home' : slug.split('/').pop()?.replace(/-/g, ' ') || 'Page');

  // Hero: the page's H1, its first following paragraph, its first link as
  // the call to action, and its first image — the same slots the builder's
  // hero renderer reads. Consumed blocks are not repeated in the body.
  const consumed = new Set<number>();
  if (h1) {
    consumed.add(firstHeadingIndex);
    const hero: Record<string, unknown> = { title: h1.text };
    for (let i = firstHeadingIndex + 1; i < blocks.length; i += 1) {
      const block = blocks[i] as Block;
      if (block.kind === 'text' && !hero.text) { hero.text = block.text; consumed.add(i); textLength += block.text.length; }
      else if (block.kind === 'link' && !hero.buttonText) { hero.buttonText = block.label; hero.buttonHref = block.href; consumed.add(i); linkCount += 1; }
      else if (block.kind === 'image' && !hero.image) { hero.image = block.src; hero.imageAlt = block.alt; consumed.add(i); imageCount += 1; }
      if (hero.text && hero.buttonText && hero.image) break;
      if (block.kind === 'heading') break;
    }
    sections.push({ id: nextId(), type: 'hero', visible: true, content: hero, settings: { layout: 'split' } });
  }

  let current: { title: string; paragraphs: string[]; links: Array<{ label: string; href: string }> } | null = null;
  const flush = () => {
    if (!current) return;
    const links = current.links;
    const body = current.paragraphs.join('\n\n');
    const extraLinks = links.slice(1);
    const text = [body, ...extraLinks.map((link) => `${link.label}: ${link.href}`)].filter(Boolean).join('\n\n');
    // A heading whose section carries no body copy still survives as a
    // titled section — a heading is content, not scaffolding.
    const chunks = text ? chunkText(text) : current.title || links.length ? [''] : [];
    chunks.forEach((chunk, chunkIndex) => {
      const content: Record<string, unknown> = { title: chunkIndex === 0 ? current?.title || '' : '', text: chunk };
      if (chunkIndex === 0 && links[0]) { content.buttonText = links[0].label; content.buttonHref = links[0].href; }
      sections.push({ id: nextId(), type: 'rich_text', visible: true, content, settings: {} });
    });
    textLength += text.length;
    linkCount += links.length;
    current = null;
  };
  const flushImages = (images: Array<Extract<Block, { kind: 'image' }>>) => {
    if (!images.length) return;
    imageCount += images.length;
    if (images.length === 1) {
      const image = images[0] as Extract<Block, { kind: 'image' }>;
      sections.push({ id: nextId(), type: 'image', visible: true, content: { image: image.src, alt: image.alt, caption: image.alt }, settings: {} });
    } else {
      sections.push({
        id: nextId(), type: 'gallery', visible: true,
        content: { items: images.map((image) => ({ image: image.src, alt: image.alt, title: image.alt })) },
        settings: {},
      });
    }
  };

  let pendingImages: Array<Extract<Block, { kind: 'image' }>> = [];
  blocks.forEach((block, index) => {
    if (consumed.has(index)) return;
    if (block.kind === 'form') {
      flush();
      if (pendingImages.length) { flushImages(pendingImages); pendingImages = []; }
      sections.push({ id: nextId(), type: 'contact_form', visible: true, content: { title: block.title, fields: block.fields }, settings: {} });
      return;
    }
    if (block.kind === 'image') { pendingImages.push(block); return; }
    if (pendingImages.length) { flush(); flushImages(pendingImages); pendingImages = []; }
    if (block.kind === 'heading') {
      flush();
      current = { title: block.text, paragraphs: [], links: [] };
    } else if (block.kind === 'text') {
      if (!current) current = { title: '', paragraphs: [], links: [] };
      current.paragraphs.push(block.text);
    } else if (block.kind === 'link') {
      if (!current) current = { title: '', paragraphs: [], links: [] };
      current.links.push({ label: block.label, href: block.href });
    }
  });
  flush();
  if (pendingImages.length) flushImages(pendingImages);

  if (!sections.length) {
    sections.push({ id: nextId(), type: 'rich_text', visible: true, content: { title, text: description }, settings: {} });
  }

  const navEntry = context.navigation.find((item) => item.slug === slug);
  const page: TenantSitePage = {
    id: pageIdForSlug(slug),
    slug,
    title,
    navLabel: navEntry?.label || title,
    showInNavigation: Boolean(navEntry) || slug === '/',
    seo: { title: docTitle || title, description, keywords: [] },
    sections,
  };
  return {
    page,
    record: {
      sourceUrl: pageUrl, slug, title,
      navLabel: navEntry?.label || null,
      showInNavigation: page.showInNavigation !== false,
      sectionCount: sections.length, imageCount, linkCount, textLength,
    },
  };
}

/**
 * Import a whole site: discover every page, convert each one, and build
 * the TenantSiteConfig the builder commits as a draft. No AI is involved
 * and no page is merged into another.
 */
export async function importSitePages(
  rawStartUrl: string,
  options: { fetchImpl?: ImportFetch; maxPages?: number; now?: Date } = {},
): Promise<SiteImportResult> {
  const { start, scopePrefix, pages, discoveredUrlCount, truncated } = await discoverSiteImport(rawStartUrl, options);
  const firstHtml = pages[0]?.html || '';
  const navigation = extractNavigation(cheerio.load(firstHtml), start.href, start.origin, scopePrefix);

  const converted = pages.map((page) => convertImportedPage(page.html, page.url, { origin: start.origin, scopePrefix, navigation }));
  const records = converted.map((entry) => entry.record);
  const tenantPages = converted.map((entry) => entry.page);

  const home = converted[0];
  const homeDoc = cheerio.load(firstHtml);
  const siteName = extractLogoText(homeDoc, start.href, start.origin, scopePrefix)
    || homeDoc('title').text().split('|').slice(1).join('|').trim()
    || homeDoc('title').text().split('|')[0]?.trim()
    || start.hostname;
  const now = (options.now || new Date()).toISOString();
  const base = buildDefaultSiteConfig({ organizationName: siteName });
  const homeHero = home?.page.sections.find((section) => section.type === 'hero');
  const homeDescription = home?.page.seo?.description || '';

  const config: TenantSiteConfig = ensureComposableSiteConfig({
    ...base,
    pages: tenantPages,
    branding: { ...base.branding, logoText: siteName },
    homepage: {
      ...base.homepage,
      heroTitle: typeof homeHero?.content.title === 'string' ? homeHero.content.title : siteName,
      heroSubtitle: typeof homeHero?.content.text === 'string' ? homeHero.content.text : homeDescription,
      heroCtaText: typeof homeHero?.content.buttonText === 'string' ? homeHero.content.buttonText : base.homepage.heroCtaText,
      heroCtaHref: typeof homeHero?.content.buttonHref === 'string' ? homeHero.content.buttonHref : base.homepage.heroCtaHref,
      heroImage: typeof homeHero?.content.image === 'string' ? homeHero.content.image : undefined,
      heroImageAlt: typeof homeHero?.content.imageAlt === 'string' ? homeHero.content.imageAlt : undefined,
    },
    footer: { ...base.footer, description: homeDescription.slice(0, 700) || siteName },
    seo: { title: home?.page.seo?.title || siteName, description: homeDescription, keywords: [] },
    meta: {
      ...(base.meta || {}),
      source: 'site-import',
      importEngine: 'lib/website-builder/site-import',
      importedFrom: start.href,
      importedAt: now,
      customerAuthoredAt: now,
      parisInterviewCompleted: false,
      requiresContentReview: true,
      sourcePageCount: records.length,
      importedPages: records,
    },
  });

  return { sourceUrl: start.href, siteName, config, pages: records, discoveredUrlCount, discoveryTruncated: truncated };
}
