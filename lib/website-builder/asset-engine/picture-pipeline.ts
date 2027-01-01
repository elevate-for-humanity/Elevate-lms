import type { TenantSiteConfig, TenantSiteSection } from '@/lib/tenant/site-types';
import { layoutOf } from './layout-library';
import { PLATFORM_BRAND_CARD, PLATFORM_LIBRARY, type PlatformImage } from './platform-library';
import { generateBrandGraphic } from './generated-graphics';
import type { BrandKit } from './brand-kit';

/**
 * The picture pipeline — every picture on an engine-built site arrives
 * through here, in this order, with its provenance recorded:
 *
 *   (a) the business's own uploaded photos;
 *   (b) the platform's owned media library (platform-library.ts);
 *   (c) AI creation — the platform CREATES the picture the brief
 *       asks for, through the shared asset-provisioning capability
 *       (lib/invicta/asset-provisioning.ts, composed in server.ts),
 *       and stores it as the site's own asset. This is the
 *       generate-on-miss tier (owner law, Dec 29, 2026: "If the
 *       page can't find a picture, the system should generate the
 *       picture it can't find automatically instead of searching");
 *   (d) licensed acquisition through the platform's server-side
 *       channels (Envato's held session first, the Pexels API as the
 *       in-request channel — composed in server.ts) — a FALLBACK
 *       only, reached when creation is not wired for this build or
 *       creation itself failed; downloaded into the site's own
 *       storage so the picture is the site's asset, with the
 *       provider's license record kept in the ledger;
 *   (e) generated graphics — brand-kit SVG artwork, for decorative
 *       slots (backdrops, CTA backgrounds, textures) and as the
 *       always-available fill when every photographic tier fails.
 *
 * Honesty rules, enforced here:
 * - A placement that presents people as the business's own (team
 *   portraits, About-page imagery, copy that says "our students / our
 *   team") resolves ONLY from the business's own uploads. No stock, no
 *   library people, no generated faces — if the business has not
 *   uploaded the photo, the slot is left empty, never filled with a
 *   stranger and never a reason to block anything.
 * - A picture the generator pre-filled from the old shared hero pool
 *   (or from another business's partner library) is treated as no
 *   picture at all and re-resolved through the pipeline.
 * - Every placed picture is written to the site's asset ledger with
 *   its source and owner.
 *
 * And the standing rule over all of it (owner correction, Dec 25,
 * 2026): the pipeline NEVER leaves a photographic slot empty and
 * nothing ever blocks over a picture. When no owned or library
 * picture fits, the picture is CREATED (tier c); when creation is
 * unavailable or fails and no licensed picture fits either, the
 * slot is filled with the site's own brand artwork — or, when
 * artwork cannot be stored, the platform's brand card, the
 * always-available right picture — and the fill is logged as a
 * substitution on the build's record, with the creation failure's
 * true reason named in the log whenever creation was attempted.
 */

export type LedgerSource = 'own-upload' | 'platform-library' | 'envato' | 'pexels' | 'ai-generated' | 'generated-graphic';

export type AssetLedgerEntry = {
  url: string;
  page?: string;
  sectionId?: string;
  placement: string;
  source: LedgerSource;
  owner: 'site' | 'platform';
  brief?: string;
  provider?: string;
  providerItemId?: string;
  itemUrl?: string;
  license?: Record<string, unknown>;
};

/** A picture cure applied to a build: a slot filled by the
 * always-available right picture, a leaked picture substituted, or a
 * people slot left empty rather than filled with a stranger. Logged on
 * the build's record (and, at save/publish time, on the saved config)
 * — the record of cures, never a list of blocks. */
export type PictureSubstitution = {
  page?: string;
  sectionId?: string;
  placement: string;
  /** The picture that was there ('' when the slot was empty). */
  from: string;
  /** The picture that is there now ('' when the slot was cleared). */
  to: string;
  action: 'substituted' | 'cleared' | 'filled';
  reason: string;
  at: string;
};

export type OwnAsset = { url: string; name: string };

export type LicensedCandidate = {
  provider: 'envato' | 'pexels';
  providerItemId: string;
  title: string;
  itemUrl: string;
  license: Record<string, unknown>;
};

export type PicturePipelineDeps = {
  brandKit: BrandKit;
  /** The site's own uploads (website-assets paths for this website). */
  listOwnAssets: () => Promise<OwnAsset[]>;
  /** Licensed channels composed by the server wiring: Envato's held
   * session first, Pexels API as the channel that answers in-request. */
  searchLicensed: (brief: string) => Promise<LicensedCandidate[]>;
  /** Download a licensed candidate into the site's own storage. */
  storeLicensed: (candidate: LicensedCandidate) => Promise<{ url: string }>;
  /** Store a generated graphic into the site's own storage. */
  storeGenerated: (svg: string, nameHint: string) => Promise<{ url: string }>;
  /** Create a photograph for this brief through the platform's
   * image creation and store it as the site's own asset (owner
   * direction, Dec 28, 2026 — the shared asset-provisioning
   * capability, lib/invicta/asset-provisioning.ts). This is the
   * generate-on-miss tier (owner law, Dec 29, 2026): the first
   * photographic resort after the business's own uploads and the
   * platform's owned library — a missing picture is GENERATED,
   * not searched for. Optional: where it is not wired,
   * photographic slots fall through to the licensed fallback and
   * then the brand-artwork tier exactly as before. Never called
   * for people-presenting or decorative slots: generated faces
   * are barred from presenting the business's own people, and
   * decorative slots belong to the brand artwork tier. */
  storeCreated?: (brief: string, nameHint: string) => Promise<{ url: string }>;
  platformLibrary?: PlatformImage[];
  /** Platform-library photography of identifiable people may be used
   * only when the build is for an Elevate-affiliated program site —
   * where that photography genuinely is the program's own. */
  allowPlatformPeople?: boolean;
  /** Bound the licensed-channel work a single generation performs. */
  maxLicensedResolutions?: number;
};

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'with', 'for', 'and', 'or', 'to', 'from', 'by',
  'photo', 'photograph', 'image', 'picture', 'shot', 'view', 'showing', 'shows', 'show',
  'wide', 'bright', 'modern', 'close', 'up', 'closeup', 'background', 'foreground',
  'our', 'their', 'its', 'his', 'her', 'your', 'my', 'we', 'they', 'it', 'is', 'are',
]);

function stemTerm(term: string): string {
  if (term.length > 5 && term.endsWith('ing')) return term.slice(0, -3);
  if (term.length > 4 && term.endsWith('ies')) return `${term.slice(0, -3)}y`;
  if (term.length > 4 && term.endsWith('es')) return term.slice(0, -2);
  if (term.length > 3 && term.endsWith('s')) return term.slice(0, -1);
  return term;
}

export function briefTerms(text: string): string[] {
  const terms = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((term) => term.length >= 3 && !STOPWORDS.has(term))
    .map(stemTerm);
  return [...new Set(terms)];
}

/** Library tags normalized with the same stemming briefs get, so
 * "remodeling" in a brief meets "remodel" in a tag list. */
function tagTerms(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => stemTerm(tag.toLowerCase())))];
}

function sharedTerms(a: string[], b: string[]): string[] {
  const set = new Set(b);
  return a.filter((term) => set.has(term));
}

const PEOPLE_PRESENTING = /(\bour\b[^.]{0,48}\b(students|team|staff|instructors|teachers|graduates|barbers|stylists|nurses|class)\b)|(\bheadshot\b)|(\bportrait of\b)|(\bmeet (the|our)\b)/i;

export function presentsOwnPeople(brief: string, placement: string, pageSlug: string): boolean {
  if (placement === 'team') return true;
  if (pageSlug === '/about' || pageSlug.startsWith('/about')) return true;
  return PEOPLE_PRESENTING.test(brief);
}

type Need = {
  page: string;
  sectionId: string;
  placement: string;
  brief: string;
  decorative: boolean;
  peoplePresenting: boolean;
  /** Unique per need — seeds the generated artwork so two slots on a
   * page never receive the identical graphic. */
  key: string;
  /** This need creates a new item when filled (a briefed-but-empty
   * gallery). A duplicate fill for a created item is dropped instead —
   * the same picture never appears twice on a page. */
  createsItem?: boolean;
  /** The brief was derived from the section's own titles (the
   * generator wrote none). Library matching accepts a single shared
   * term for derived briefs — the business's own trade word is enough
   * for the platform's own photography. */
  derived?: boolean;
  apply: (url: string, alt?: string) => void;
  currentAlt: () => string;
  setAlt: (alt: string) => void;
};

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isBackfillUrl(url: string, declaredPartner: string): boolean {
  if (!url) return false;
  if (url.includes('/images/heroes/')) return true;
  const partner = url.match(/\/images\/partners\/([^/]+)\//);
  if (partner && partner[1].toLowerCase() !== declaredPartner) return true;
  return false;
}

function pageTitleOf(config: TenantSiteConfig, slug: string): string {
  return text((config.pages || []).find((page) => page.slug === slug)?.title);
}

function collectNeeds(config: TenantSiteConfig): Need[] {
  const needs: Need[] = [];
  let needCounter = 0;
  const keyFor = (page: string, sectionId: string, placement: string) => `${page}:${sectionId}:${placement}:${needCounter++}`;
  const declaredPartner = text(config.meta?.partnerSlug).toLowerCase();

  let derivedBriefPending = false;
  const photoNeed = (
    page: string, section: TenantSiteSection, placement: string,
    get: () => string, apply: (url: string) => void, brief: string,
    decorative = false,
  ) => {
    derivedBriefPending = false;
    const current = get();
    if (current && !isBackfillUrl(current, declaredPartner)) return;
    if (!brief && !current) {
      // The generator does not always write an image brief (whole
      // heroes arrive unbriefed). A missing brief is not a missing
      // picture: derive one from the section's own title, the page
      // title and the business name, so the slot still resolves
      // through the pipeline instead of shipping bare.
      const derived = [text(section.content?.title), pageTitleOf(config, page), text(config.branding?.logoText)]
        .filter(Boolean).join(' ');
      if (!derived) return;
      brief = derived;
      derivedBriefPending = true;
    }
    needs.push({
      page, sectionId: section.id, placement, brief,
      key: keyFor(page, section.id, placement),
      derived: derivedBriefPending,
      decorative,
      peoplePresenting: presentsOwnPeople(brief, placement, page),
      apply: (url) => apply(url),
      currentAlt: () => text(section.content?.imageAlt) || text(section.content?.alt),
      setAlt: (alt) => { section.content.imageAlt = alt; },
    });
  };

  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      const content = section.content || (section.content = {});
      const brief = text(content.imageBrief);
      const layout = layoutOf(section);

      if (section.type === 'hero') {
        photoNeed(page.slug, section, 'hero',
          () => text(content.image), (url) => { content.image = url; }, brief);
        if (layout?.id === 'hero-backdrop') {
          photoNeed(page.slug, section, 'backdrop',
            () => text(content.backdropImage), (url) => { content.backdropImage = url; },
            brief || 'brand backdrop texture', true);
        }
      } else if (section.type === 'rich_text') {
        photoNeed(page.slug, section, 'split',
          () => text(content.image), (url) => { content.image = url; }, brief);
      } else if (section.type === 'cta') {
        photoNeed(page.slug, section, 'background',
          () => text(content.image), (url) => { content.image = url; }, brief, true);
      } else if (section.type === 'image') {
        photoNeed(page.slug, section, 'image',
          () => text(content.image), (url) => { content.image = url; }, brief);
      } else if (section.type === 'team') {
        const items = Array.isArray(content.items) ? content.items as Array<Record<string, unknown>> : [];
        items.forEach((item, index) => {
          if (text(item.image) && !isBackfillUrl(text(item.image), declaredPartner)) return;
          const name = text(item.name) || text(item.title);
          if (!name) return;
          needs.push({
            page: page.slug, sectionId: section.id, placement: 'team',
            key: keyFor(page.slug, section.id, 'team'),
            brief: `Portrait of ${name}${text(item.role) ? `, ${text(item.role)}` : ''}`,
            decorative: false, peoplePresenting: true,
            apply: (url) => { item.image = url; },
            currentAlt: () => text(item.imageAlt) || text(item.alt),
            setAlt: (alt) => { item.imageAlt = alt; },
          });
          void index;
        });
      } else if (section.type === 'gallery') {
        const items = Array.isArray(content.items) ? content.items as Array<Record<string, unknown>> : [];
        if (items.length) {
          items.forEach((item) => {
            if (text(item.image) && !isBackfillUrl(text(item.image), declaredPartner)) return;
            needs.push({
              page: page.slug, sectionId: section.id, placement: 'gallery',
              key: keyFor(page.slug, section.id, 'gallery'),
              brief: brief || text(item.title) || text(content.title),
              decorative: false,
              peoplePresenting: presentsOwnPeople(brief || text(item.title), 'gallery', page.slug),
              apply: (url) => { item.image = url; },
              currentAlt: () => text(item.imageAlt) || text(item.alt),
              setAlt: (alt) => { item.imageAlt = alt; },
            });
          });
        } else if (brief) {
          // A gallery the generator briefed but never populated: build
          // its items from resolved pictures — four slots, each filled
          // by a distinct picture (the pipeline never repeats a picture
          // on a page; the always-available fill below is seeded per
          // slot, so even the fills are distinct).
          for (let slot = 0; slot < 4; slot += 1) {
            needs.push({
              page: page.slug, sectionId: section.id, placement: 'gallery',
              key: keyFor(page.slug, section.id, 'gallery'),
              brief, decorative: false,
              peoplePresenting: presentsOwnPeople(brief, 'gallery', page.slug),
              createsItem: true,
              apply: (url) => {
                const list = Array.isArray(content.items) ? content.items as Array<Record<string, unknown>> : (content.items = [] as unknown as Record<string, unknown>[]);
                (list as Array<Record<string, unknown>>).push({ image: url, imageAlt: '' });
              },
              currentAlt: () => '',
              setAlt: () => undefined,
            });
          }
        }
      }
    }
  }
  return needs;
}

function neutralAlt(candidate: LicensedCandidate | PlatformImage): string {
  const raw = 'title' in candidate ? candidate.title : candidate.tags.join(' ');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 140);
}

export async function resolveSitePictures(
  config: TenantSiteConfig,
  deps: PicturePipelineDeps,
): Promise<{ config: TenantSiteConfig; ledger: AssetLedgerEntry[]; substitutions: PictureSubstitution[] }> {
  const result = structuredClone(config);
  const library = deps.platformLibrary || PLATFORM_LIBRARY;
  const ledger: AssetLedgerEntry[] = [];
  const substitutions: PictureSubstitution[] = [];
  const stamp = () => new Date().toISOString();
  const needs = collectNeeds(result);
  const ownAssets = await deps.listOwnAssets().catch(() => [] as OwnAsset[]);
  const usedOnPage = new Map<string, Set<string>>();
  const usedLicensed = new Set<string>();
  let licensedResolutions = 0;
  const maxLicensed = deps.maxLicensedResolutions ?? 12;

  const used = (page: string, url: string) => {
    if (!usedOnPage.has(page)) usedOnPage.set(page, new Set());
    return usedOnPage.get(page)!.has(url);
  };
  const place = (need: Need, url: string, entry: Omit<AssetLedgerEntry, 'url' | 'page' | 'sectionId' | 'placement' | 'brief'>, alt?: string) => {
    need.apply(url);
    if (!need.currentAlt()) need.setAlt((alt || need.brief).slice(0, 140));
    if (!usedOnPage.has(need.page)) usedOnPage.set(need.page, new Set());
    usedOnPage.get(need.page)!.add(url);
    ledger.push({ url, page: need.page, sectionId: need.sectionId, placement: need.placement, brief: need.brief, ...entry });
  };

  for (const need of needs) {
    const terms = briefTerms(need.brief);

    // (a) The business's own uploads.
    const ownScored = ownAssets
      .map((asset) => ({ asset, shared: sharedTerms(terms, briefTerms(asset.name.replace(/[-_]+/g, ' '))) }))
      .filter((entry) => entry.shared.length >= 1 && !used(need.page, entry.asset.url))
      .sort((a, b) => b.shared.length - a.shared.length || a.asset.url.localeCompare(b.asset.url));
    if (ownScored.length) {
      place(need, ownScored[0].asset.url, { source: 'own-upload', owner: 'site' }, need.brief);
      continue;
    }
    if (need.peoplePresenting) {
      // A people slot with no matching upload of the business's own is
      // left empty — cleared of any borrowed picture it arrived with —
      // and the cure is logged. A stand-in is never published as a real
      // person, and the empty slot blocks nothing.
      need.apply('');
      substitutions.push({
        page: need.page, sectionId: need.sectionId, placement: need.placement,
        from: '', to: '', action: 'cleared', at: stamp(),
        reason: 'This picture presents the business’s own people, so it can only come from the business’s own uploads — and none of their uploads match it. The slot is left empty until the real photo is uploaded; a stand-in is never published as a real person.',
      });
      continue;
    }

    // (b) The platform's owned library.
    const libraryScored = library
      .filter((entry) => !entry.people || deps.allowPlatformPeople)
      .map((entry) => ({ entry, shared: sharedTerms(terms, tagTerms(entry.tags)) }))
      .filter((entry) => entry.shared.length >= (need.derived ? 1 : 2) && !used(need.page, entry.entry.path))
      .sort((a, b) => b.shared.length - a.shared.length || a.entry.path.localeCompare(b.entry.path));
    if (libraryScored.length) {
      const best = libraryScored[0].entry;
      place(need, best.path, { source: 'platform-library', owner: 'platform' }, neutralAlt(best));
      continue;
    }

    // (c) AI creation — generate-on-miss (owner law, Dec 29,
    // 2026: a page that can't find its picture gets the picture
    // GENERATED, automatically, instead of the system searching
    // for one). The platform creates the picture for this brief
    // and delivers it into the site's own storage, so it is the
    // site's asset like every other tier's. Photographic slots
    // only: decorative slots belong to the brand artwork tier,
    // and people-presenting slots never reach here (they resolve
    // only from the business's own uploads, above). A creation
    // failure is recorded with its true reason and falls through
    // to the licensed fallback — never a silent placeholder.
    let creationFailure = '';
    if (!need.decorative && deps.storeCreated) {
      try {
        const created = await deps.storeCreated(need.brief, `${need.placement}-${need.sectionId}`);
        place(need, created.url, { source: 'ai-generated', owner: 'site' }, need.brief);
        continue;
      } catch (error) {
        creationFailure = error instanceof Error ? error.message : String(error);
      }
    }

    // (d) Licensed acquisition (Envato session, then Pexels API)
    // — the fallback tier, reached only when creation is not
    // wired for this build or creation itself failed above.
    let placed = false;
    if (licensedResolutions < maxLicensed) {
      try {
        const candidates = await deps.searchLicensed(need.brief);
        const scored = candidates
          .filter((candidate) => !usedLicensed.has(`${candidate.provider}:${candidate.providerItemId}`))
          .map((candidate) => ({ candidate, shared: sharedTerms(terms, briefTerms(candidate.title)) }))
          .filter((entry) => entry.shared.length >= 2)
          .sort((a, b) => b.shared.length - a.shared.length || a.candidate.providerItemId.localeCompare(b.candidate.providerItemId));
        if (scored.length) {
          const stored = await deps.storeLicensed(scored[0].candidate);
          usedLicensed.add(`${scored[0].candidate.provider}:${scored[0].candidate.providerItemId}`);
          licensedResolutions += 1;
          place(need, stored.url, {
            source: scored[0].candidate.provider, owner: 'site',
            provider: scored[0].candidate.provider, providerItemId: scored[0].candidate.providerItemId,
            itemUrl: scored[0].candidate.itemUrl, license: scored[0].candidate.license,
          }, neutralAlt(scored[0].candidate));
          placed = true;
        }
      } catch {
        // A channel failure is a fall-through, never a stop: the
        // remaining tiers still run.
      }
    }
    if (placed) continue;

    // (e) The always-available right picture — never a block,
    // never an empty slot (owner correction, Dec 25, 2026). The site's
    // own brand artwork, generated from its kit and seeded per slot so
    // no two slots share one graphic; when artwork cannot be stored
    // (no target site yet), the platform's brand card fills the slot.
    // Both are logged as substitutions on the build's record.
    try {
      const graphic = generateBrandGraphic(deps.brandKit, need.key);
      const stored = await deps.storeGenerated(graphic.svg, `${need.placement}-${need.sectionId}`);
      place(need, stored.url, { source: 'generated-graphic', owner: 'site' }, `${deps.brandKit.businessName} brand artwork`);
      substitutions.push({
        page: need.page, sectionId: need.sectionId, placement: need.placement,
        from: '', to: stored.url, action: 'filled', at: stamp(),
        reason: `No owned or library picture matched this brief${creationFailure ? `, picture creation was attempted and failed (${creationFailure})` : ''}, and no licensed picture matched, so the site’s own brand artwork fills the slot — a designed fill, never a borrowed picture.`,
      });
      continue;
    } catch {
      // Fall through to the brand card.
    }
    if (need.createsItem && used(need.page, PLATFORM_BRAND_CARD)) {
      // A created item filled with the same brand card already on this
      // page would publish as a duplicate picture. Drop the created
      // slot instead — the gallery keeps the one card it has.
      substitutions.push({
        page: need.page, sectionId: need.sectionId, placement: need.placement,
        from: '', to: '', action: 'cleared', at: stamp(),
        reason: 'This created gallery slot would have repeated the platform brand card already on the page, so the slot was dropped rather than duplicating a picture.',
      });
      continue;
    }
    place(need, PLATFORM_BRAND_CARD, { source: 'platform-library', owner: 'platform' }, `${deps.brandKit.businessName} — Elevate for Humanity brand card`);
    substitutions.push({
      page: need.page, sectionId: need.sectionId, placement: need.placement,
      from: '', to: PLATFORM_BRAND_CARD, action: 'filled', at: stamp(),
      reason: `No owned or library picture matched this brief${creationFailure ? `, picture creation was attempted and failed (${creationFailure})` : ''}, no licensed picture matched, and brand artwork could not be stored, so the platform’s brand card fills the slot — the always-available right picture.`,
    });
  }

  // The share image is the site's own hero, never a platform default:
  // when the homepage hero resolved and no share image is set, the
  // hero becomes the share image and the ledger says so.
  const home = (result.pages || []).find((page) => page.slug === '/');
  const homeHero = home?.sections.find((section) => section.type === 'hero' && section.visible !== false);
  const heroUrl = text(homeHero?.content?.image);
  // A share image augments the canonical homepage; it must not synthesize
  // a partial homepage for malformed legacy input that lacks required fields.
  if (heroUrl && result.homepage && !text(result.homepage.heroImage)) {
    result.homepage.heroImage = heroUrl;
    result.homepage.heroImageAlt = text(homeHero?.content?.imageAlt);
    const heroEntry = ledger.find((entry) => entry.url === heroUrl && entry.placement === 'hero');
    if (heroEntry) ledger.push({ ...heroEntry, placement: 'share' });
  }

  return { config: result, ledger, substitutions };
}
