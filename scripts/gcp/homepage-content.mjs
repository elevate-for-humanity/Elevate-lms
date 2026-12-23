import { load } from 'cheerio';
import assert from 'node:assert/strict';
import { isWithdrawnProgramRequest } from '../../lib/programs/withdrawn-programs.mjs';

/** PR #3034 authorizes discovery of the informational spotlight, not admission. */
export function assertBookkeepingNavigationContract(html) {
  const page = load(html);
  page('script,style,template').remove();
  const links = page('a[href="/programs/bookkeeping"]').filter((_, node) =>
    /(?:Bookkeeping\s*\/\s*Financial Literacy|Financial Literacy\s*\/\s*Bookkeeping|Bookkeeping\s*&\s*Financial Literacy)/i.test(page(node).text()));
  assert.ok(links.length, 'Approved Bookkeeping information link is missing');
}

/** The public outline and spotlight must render while enrollment remains closed. */
export function assertBookkeepingSpotlightContract(html) {
  const page = load(html);
  page('script,style,template').remove();
  const main = page('main');
  assert.match(main.find('h1').text(), /Bookkeeping \/ Financial Literacy/,
    'The Bookkeeping program heading must render in main content');
  assert.match(main.find('h2').text(), /Program outline/, 'The Bookkeeping outline must render in main content');
  assert.ok(main.find('iframe[src^="https://open.spotify.com/embed/episode/5oL9hZPhgmCkXOliXYY15l"]').length,
    'Bookkeeping spotlight must render the approved Regions Bank video');
  assert.match(main.text(), /New enrollment for this offering is currently closed/);
  const origin = 'https://www.elevateforhumanity.org';
  const enrollmentLinks = main.find('a[href]').filter((_, node) => {
    try {
      const url = new URL(page(node).attr('href'), origin);
      return url.origin === origin && /^\/(?:apply|enroll|checkout)(?:\/|$)/i.test(url.pathname);
    } catch { return false; }
  });
  assert.equal(enrollmentLinks.length, 0, 'Closed Bookkeeping must not offer enrollment');
  // Shared page facts may render outside main; do not allow targeted withdrawn
  // enrollment links there either. Unrelated global navigation stays available.
  const withdrawnLinks = page('a[href]').filter((_, node) => {
    try {
      const url = new URL(page(node).attr('href'), origin);
      if (url.origin !== origin) return false;
      return isWithdrawnProgramRequest(url.pathname, url.searchParams.get('program'));
    } catch { return false; }
  });
  assert.equal(withdrawnLinks.length, 0, 'Bookkeeping page must not link to a withdrawn program entry');
}
/** Read page content, excluding scripts and treating discretionary hyphens as layout. */
export function normalizeHomepageText(html) {
  const page = load(html);
  page('script,style,template').remove();
  return page.root().text().replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
}

/** Validate the rendered, named Host Shop region rather than serialized React data. */
export function assertHomepageHostShopContract(html) {
  const page = load(html);
  page('script,style,template').remove();
  const section = page('section#barber-beauty-network');
  assert.equal(section.length, 1, 'Homepage must render one combined Barber & Beauty section');
  const headingId = section.attr('aria-labelledby');
  const heading = section.find('h2').filter((_, node) => page(node).attr('id') === headingId);
  assert.equal(heading.length, 1, 'Host Shop region must reference its own visible heading');
  assert.equal(heading.text().replace(/\s+/g, ' ').trim(), 'Barber & Beauty Apprenticeships');
  assert.ok(section.is('[data-scroll-narration]'), 'Host Shop region must participate in page narration');
  assert.match(section.attr('data-narration') || '', /licensed supervision/);
  assert.equal(section.attr('data-narration-style'), 'instructor');
  assert.ok(section.find('a[href="/partners/host-shops"]').length, 'Host Shop join path must remain available');
  assert.ok(section.find('a[href="/barber-and-beauty-apprenticeships"]').length, 'Beauty program discovery must remain available');
  const shops = section.find('[data-featured-shops] [data-featured-shop]');
  assert.ok(shops.length > 0, 'Actual featured Host Shop cards must be rendered');
  shops.each((_, node) => {
    const shop = page(node);
    assert.ok(shop.find('a[href^="/host-shops/"]').length, 'Featured shop must have a profile link');
    const photo = shop.find('img').first();
    const alt = photo.attr('alt') || '';
    assert.ok(photo.attr('src'), 'Featured shop photograph must have a source');
    assert.ok(alt.trim().length > 10 && !alt.includes('PLATFORM_DEFAULTS'), 'Featured shop photograph must have human-readable alternative text');
  });
}
