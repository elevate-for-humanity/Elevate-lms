/* eslint-disable @next/next/no-img-element */
'use client';

import { Component, Fragment, type CSSProperties, type ErrorInfo, type MouseEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import './legacy83-premium.css';
import { applyLegacy83SandboxParity, LEGACY83_WEBSITE_ID } from '@/lib/tenant/legacy83-sandbox-parity';
import './website-designs.css';
import './website-premium.css';
import './tenant-introduction-band.css';
import './invicta-theme.css';
import { readWebsiteDesign } from '@/lib/website-builder/design-choices';
import { TenantCommerce, TenantBagButton, TenantAddToBag } from './TenantShoppingBag';
import { ChartNoAxesCombined, UsersRound, Sprout, Flag } from 'lucide-react';
import { WellnessStorefront } from '@/components/tenant/WellnessStorefront';
import { TenantSiteFooter } from './TenantSiteFooter';
import { TenantGroupedLinks } from './TenantGroupedLinks';
import { resolveSiteLinkGroups } from '@/lib/tenant/site-navigation';
import { TenantIntroduction } from '@/components/tenant/TenantIntroduction';
import { useReadOnlyTenantPreview, useTenantRequestHeaders } from '@/components/tenant/TenantPreviewContext';
import { tenantSectionNarration } from '@/components/tenant/tenant-scroll-narration';
import { applyPaulMarketingRequirements, PaulSponsorBanner, PaulSponsoredTraining, ELEVATE_TRAINING_APPLY } from '@/components/tenant/PaulSponsoredTraining';
import { TenantPhoenixHero } from '@/components/tenant/TenantPhoenixHero';
import { TenantChoiceSection } from '@/components/tenant/TenantChoiceSection';
import { TenantParis } from '@/components/tenant/TenantParis';
import { TenantCleaningBooking, TenantCleaningProvider, TenantCleaningOffer } from '@/components/tenant/TenantCleaningNetwork';
import { TenantCleaningMembership } from '@/components/tenant/TenantCleaningMembership';
import { TenantHiringApplication } from '@/components/tenant/TenantHiringApplication';
import { tenantSiteHref as hrefFor } from '@/lib/tenant/site-links';
import type { PublishedTenantSite, TenantSiteSection } from '@/lib/tenant/site-types';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import { TenantAssessment, TenantEvents, TenantJournal } from '@/components/tenant/TenantInteractiveSections';
import {
  TenantCustomLeadForm,
  TenantLeadForm,
  TenantTrackedLink,
  type TenantCustomFormField,
} from '@/components/tenant/TenantSiteClientOps';
/* The Invicta interactive simulation ("Try it out for free") is a heavy
   client component with a 3D studio floor. It is loaded lazily and only
   ever mounts on a page whose config carries an `invicta_demo` section,
   so no other tenant site pays for its bundle. */
const InvictaSimDemo = dynamic(
  () => import('@/apps/marketing/components/invicta/InvictaSimDemo').then((mod) => mod.InvictaSimDemo),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[320px] items-center justify-center rounded-3xl bg-slate-950 px-6 text-center">
        <p role="status" className="rounded-full bg-slate-950/85 px-4 py-2 text-sm font-bold text-amber-300 ring-1 ring-amber-500/40">
          Loading the live demo…
        </p>
      </div>
    ),
  },
);


function external(href: string) {
  return /^https?:\/\//i.test(href);
}


function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function safeBackdropImage(value: unknown) {
  const url = text(value).trim();
  if (!url || [...url].some(character => character.charCodeAt(0) <= 32 || character === '\\')) return '';
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try { const parsed = new URL(url); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? url : ''; } catch { return ''; }
}

function list(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>>
    : [];
}

function customFields(value: unknown): TenantCustomFormField[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(['text', 'email', 'tel', 'textarea', 'select', 'provider_rate']);
  return value.slice(0, 20).flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const raw = entry as Record<string, unknown>;
    const name = text(raw.name).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    const label = text(raw.label).slice(0, 160);
    if (!name || !label) return [];
    const requestedType = text(raw.type);
    const type = allowed.has(requestedType)
      ? requestedType as TenantCustomFormField['type']
      : 'text';
    return [{
      name,
      label,
      type,
      required: raw.required === true,
      options: Array.isArray(raw.options)
        ? raw.options.map((option) => text(option).slice(0, 120)).filter(Boolean).slice(0, 30)
        : undefined,
    }];
  });
}

function ActionLink({
  href,
  children,
  primary,
  basePath,
  eventName = 'cta_click',
}: {
  href: string;
  children: ReactNode;
  primary: string;
  basePath: string;
  eventName?: 'cta_click' | 'booking_click' | 'product_click';
}) {
  const resolved = hrefFor(href, basePath);
  return (
    <TenantTrackedLink
      href={resolved}
      eventName={eventName}
      external={external(resolved)}
      className="inline-flex rounded-full px-6 py-3 font-black text-white shadow-sm"
      style={{ backgroundColor: primary }}
    >
      {children}
    </TenantTrackedLink>
  );
}

/**
 * An individual tenant section must not crash the rest of a published site.
 * Render errors remain scoped to the section; navigation, other sections and
 * commerce remain available. Keys include website/page/section so a failed
 * preview section does not carry its error state into another page.
 */
class TenantSectionBoundary extends Component<
  { children: ReactNode; sectionId: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    // Log the exception server-side/client-side without leaking it to visitors.
    console.error('[tenant-section] Rendering failed', { sectionId: this.props.sectionId, error });
  }

  render() {
    if (this.state.failed) {
      return <section data-section-id={this.props.sectionId} role="status" className="mx-auto max-w-4xl px-5 py-10 text-slate-600">This section is temporarily unavailable.</section>;
    }
    return this.props.children;
  }
}

function Section({ section, primary, secondary, basePath, websiteId, businessName, isPageHeading = false, scrollNarration = false }: { section: TenantSiteSection; primary: string; secondary: string; basePath: string; websiteId: string; businessName: string; isPageHeading?: boolean; scrollNarration?: boolean }) {
  if (section.visible === false) return null;
  const c = section.content || {};
  const narration = tenantSectionNarration(section, scrollNarration);
  const align = text(section.settings?.align) || 'left';
  const centered = align === 'center';
  const variant = text(section.settings?.variant);

  if (section.type === 'cleaning_booking') return <TenantCleaningBooking />;
  if (section.type === 'cleaning_provider') return <TenantCleaningProvider />;
  if (section.type === 'cleaning_offer') return <TenantCleaningOffer />;
  if (section.type === 'cleaning_membership') return <TenantCleaningMembership accent={primary} />;

  if (section.type === 'hiring_application') return <TenantHiringApplication websiteId={websiteId} businessName={businessName} accent={primary} />;

  if (section.type === 'hero') {
    const image = text(c.image);
    const backdropImage = safeBackdropImage(c.backdropImage);
    const backdropPosition = section.settings?.backdropPosition === 'right' || section.settings?.backdropPosition === 'left' ? section.settings.backdropPosition : 'full';
    const backdropOpacity = typeof section.settings?.backdropOpacity === 'number' && Number.isFinite(section.settings.backdropOpacity) ? Math.min(100, Math.max(0, section.settings.backdropOpacity)) / 100 : 0.12;
    const imageFit = section.settings?.imageFit === 'contain' || section.settings?.imageFit === 'cover' ? section.settings.imageFit : undefined;
    // A contained image can declare the colour its frame sits on, so artwork
    // with its own field (e.g. a logo on black) blends into the frame instead
    // of letterboxing against the default slate.
    const frameBackgroundRaw = text(section.settings?.frameBackground);
    const frameBackground = /^#[0-9a-fA-F]{3,8}$/.test(frameBackgroundRaw) || /^rgba?\([\d\s.,%]+\)$/.test(frameBackgroundRaw) ? frameBackgroundRaw : undefined;
    const imageFrame = section.settings?.imageFrame === 'plain' ? 'plain' : undefined;
    const mobileOrder = section.settings?.mobileOrder === 'copy-first' || section.settings?.mobileOrder === 'image-first' ? section.settings.mobileOrder : undefined;
    const Heading = isPageHeading ? 'h1' : 'h2';
    const title = text(c.title);
    const highlight = text(c.titleHighlight);
    const highlightAt = highlight ? title.indexOf(highlight) : -1;
    const titleLines = Array.isArray(c.titleLines) ? c.titleLines.map(text).filter(Boolean) : [];
    const highlights = list(c.highlights);
    const highlightIcons = [ChartNoAxesCombined, UsersRound, Sprout];
    const imageSegment = typeof c.imageSegment === 'number' && c.imageSegment >= 0 && c.imageSegment <= 3 ? c.imageSegment : null;
    // Opt-in WebGL hero treatment: the phoenix mark, cut from the site's own
    // artwork, animated in 3D. Static logo remains the fallback.
    const phoenix3d = section.settings?.heroTreatment === 'phoenix-3d';
    // The phoenix treatment carries its own artwork (the three cut pieces,
    // and the mark they were cut from as the static fallback), so it must
    // never be gated on the hero's content image: a hero with the treatment
    // switched on but no image set still gets its 3D phoenix. (joininvicta's
    // hero has no content image; the treatment silently never rendered.)
    const heroImage = phoenix3d ? image || '/images/invicta/phoenix-mark.png' : image;
    const hasMedia = Boolean(heroImage);
    const introduction = text(c.narration).trim() ? <TenantIntroduction narration={text(c.narration)} audioUrl={text(c.audioUrl)} musicUrl={text(c.musicUrl)} narrator={text(c.narrator) || 'warm'} scrollGuided={scrollNarration} /> : null;
    const introductionAbove = section.settings?.introductionPlacement === 'before-hero';
    return (
      <>
        {introductionAbove && introduction ? (
          <section {...narration} className="tenant-introduction-band" aria-label={text(c.introductionTitle) || 'Listen to this page'} style={{ color: primary }}>
            <div>
              <p className="tenant-introduction-title">{text(c.introductionTitle) || 'Listen to this page'}</p>
              {introduction}
            </div>
          </section>
        ) : null}
      <section {...(introductionAbove && introduction ? {} : narration)} className="tenant-hero border-b border-black/5" data-has-backdrop={Boolean(backdropImage)} style={backdropImage ? { position: 'relative', isolation: 'isolate', overflow: 'hidden' } : undefined} data-has-image={Boolean(image)} data-image-frame={imageFrame} data-mobile-order={mobileOrder} data-variant={variant} data-layout={text(section.settings?.layout) || 'split'}>
        {backdropImage ? <img className="tenant-hero-backdrop" src={backdropImage} alt="" aria-hidden="true" draggable={false} style={{ position: 'absolute', top: 0, bottom: 0, ...(backdropPosition === 'left' ? { left: 0 } : { right: 0 }), width: backdropPosition === 'full' ? '100%' : '65%', height: '100%', objectFit: 'cover', opacity: backdropOpacity, pointerEvents: 'none', zIndex: 0 }} /> : null}
        <div style={backdropImage ? { position: 'relative', zIndex: 1 } : undefined} className={`mx-auto grid max-w-7xl items-center gap-12 px-5 py-20 sm:px-6 lg:py-28 ${hasMedia ? 'lg:grid-cols-2' : ''}`}>
          <div className={centered || !hasMedia ? 'text-center' : ''}>
            {text(c.eyebrow) ? <p className="text-sm font-black uppercase tracking-[0.18em]" style={{ color: secondary }}>{text(c.eyebrow)}</p> : null}
            <Heading className="mt-4 text-4xl font-black leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl">{titleLines.length ? titleLines.map((line, index) => <span className="tenant-title-line" key={index}>{index > 0 ? ' ' : ''}{highlight && line.includes(highlight) ? <>{line.slice(0, line.indexOf(highlight))}<em>{highlight}</em>{line.slice(line.indexOf(highlight) + highlight.length)}</> : line}</span>) : highlightAt >= 0 ? <><span className="tenant-title-prefix">{title.slice(0, highlightAt)}</span><span className="tenant-title-highlight">{highlight}</span>{title.slice(highlightAt + highlight.length)}</> : title}</Heading>
            {text(c.text) ? <p className={`mt-5 text-lg leading-8 text-slate-600 ${centered || !hasMedia ? 'mx-auto max-w-3xl' : 'max-w-2xl'}`}>{text(c.text)}</p> : null}
            {text(c.veteranAcknowledgement) ? <p className="tenant-veteran-note"><Flag aria-hidden="true" /><span>{text(c.veteranAcknowledgement)}</span></p> : null}
            {!introductionAbove ? introduction : null}
            {text(c.buttonText) || text(c.secondaryButtonText) ? <div className={`tenant-hero-actions mt-8 flex flex-wrap gap-4 ${centered || !hasMedia ? 'justify-center' : ''}`}>{text(c.buttonText) ? <ActionLink href={text(c.buttonHref) || '/contact'} primary={primary} basePath={basePath}>{text(c.buttonText)}</ActionLink> : null}{text(c.secondaryButtonText) ? <ActionLink href={text(c.secondaryButtonHref) || '/services'} primary={secondary} basePath={basePath}>{text(c.secondaryButtonText)}</ActionLink> : null}</div> : null}
            {highlights.length ? <div className="tenant-hero-highlights">{highlights.slice(0, 3).map((item, index) => { const Icon = highlightIcons[index] || Sprout; return <div key={index}><Icon aria-hidden="true" /><strong>{text(item.title)}</strong><span>{text(item.text)}</span></div>; })}</div> : null}
          </div>
          {heroImage ? (phoenix3d ? <TenantPhoenixHero image={heroImage} imageAlt={text(c.imageAlt) || text(c.title)} caption={text(c.imageCaption)} /> : <figure className="tenant-hero-media"><div data-image-strip={imageSegment !== null} style={frameBackground ? { backgroundColor: frameBackground } : undefined} className="tenant-hero-image-frame overflow-hidden rounded-[2rem] bg-slate-100 shadow-2xl ring-1 ring-black/5"><img src={heroImage} alt={text(c.imageAlt) || text(c.title)} style={{ ...(imageSegment !== null ? { width: '400%', maxWidth: 'none', height: 'auto', minHeight: 0, position: 'absolute' as const, top: '50%', left: 0, transform: `translate(-${imageSegment * 25}%, -50%)` } : text(c.imageMask).startsWith('/images/legacy83/') ? { maskImage: `url("${text(c.imageMask)}")`, maskSize: '100% 100%', maskRepeat: 'no-repeat' } : {}), ...(imageSegment === null && imageFit ? { objectFit: imageFit } : {}) }} className={section.settings?.imageFit === 'contain' ? 'h-full min-h-80 w-full object-contain' : 'h-full min-h-80 w-full object-cover'} /></div>{text(c.imageCaption) ? <figcaption className="mt-6 text-center text-sm">{text(c.imageCaption)}</figcaption> : null}</figure>) : null}
        </div>
      </section>
      </>
    );
  }

  // Both the generator and saved projects use this composition; it is not tied
  // to one customer's template or a parallel standalone application.
  if (section.type === 'cta' && section.settings?.layout === 'choices') {
    return <TenantChoiceSection content={c} primary={primary} basePath={basePath} narration={narration} />;
  }
  if ((section.type === 'rich_text' || section.type === 'cta') && section.settings?.layout === 'split' && text(c.image)) {
    const imageFirst = section.settings?.imagePosition === 'left';
    return <section {...narration} data-section-id={section.id} data-image-position={imageFirst ? 'left' : 'right'} className="tenant-editorial-split mx-auto grid max-w-7xl items-center gap-10 px-5 py-14 sm:px-6 lg:grid-cols-2">
      <div className="tenant-editorial-copy min-w-0">
        {text(c.eyebrow) ? <p className="text-xs font-bold uppercase tracking-[.2em]" style={{ color: secondary }}>{text(c.eyebrow)}</p> : null}
        <h2 className="mt-4 text-3xl font-black sm:text-4xl">{text(c.title)}</h2>
        {text(c.text) ? <div className="mt-5 whitespace-pre-wrap leading-8 text-slate-600">{text(c.text)}</div> : null}
        {text(c.email) ? <p className="mt-4"><a href={`mailto:${text(c.email)}`}>{text(c.email)}</a></p> : null}
        {text(c.phone) ? <p className="mt-2"><a href={`tel:${text(c.phone)}`}>{text(c.phone)}</a></p> : null}
        {text(c.buttonText) ? <div className="mt-7"><ActionLink href={text(c.buttonHref) || '/contact'} primary={primary} basePath={basePath}>{text(c.buttonText)}</ActionLink></div> : null}
      </div>
      <figure className="tenant-editorial-media min-w-0">
        <img src={text(c.image)} alt={text(c.imageAlt)} loading="lazy" className="aspect-[4/3] w-full rounded-2xl object-cover" />
        {text(c.imageCaption) ? <figcaption className="mt-3 text-sm text-slate-600">{text(c.imageCaption)}</figcaption> : null}
      </figure>
    </section>;
  }

  if (section.type === 'rich_text') {
    return <section {...narration} data-section-id={section.id} className="mx-auto max-w-4xl px-5 py-14 sm:px-6">{text(c.title) ? <h2 className="text-3xl font-black">{text(c.title)}</h2> : null}<div className="mt-5 whitespace-pre-wrap text-base leading-8 text-slate-600">{text(c.text)}</div>{text(c.email) ? <p className="mt-4 font-bold"><a href={`mailto:${text(c.email)}`} style={{ color: primary }}>{text(c.email)}</a></p> : null}{text(c.phone) ? <p className="mt-2 font-bold"><a href={`tel:${text(c.phone)}`} style={{ color: primary }}>{text(c.phone)}</a></p> : null}{text(c.buttonText) ? <div className="mt-7"><ActionLink href={text(c.buttonHref) || '/contact'} primary={primary} basePath={basePath}>{text(c.buttonText)}</ActionLink></div> : null}</section>;
  }

  if (section.type === 'features' || section.type === 'services' || section.type === 'pricing' || section.type === 'team') {
    const items = list(c.items);
    return (
      <section {...narration} className="tenant-cards mx-auto max-w-7xl px-5 py-14 sm:px-6" data-variant={variant} data-section-id={section.id}>
        <div className="tenant-section-intro">
        {text(c.eyebrow) ? <p className="text-sm font-black uppercase tracking-[0.18em]" style={{ color: secondary }}>{text(c.eyebrow)}</p> : null}
        {text(c.title) ? <h2 className="mt-2 text-3xl font-black">{text(c.title)}</h2> : null}
        {text(c.text) ? <p className="mt-3 max-w-3xl leading-7 text-slate-600">{text(c.text)}</p> : null}
        {text(c.buttonText) ? <div className="mt-8"><ActionLink href={text(c.buttonHref) || '/contact'} primary={primary} basePath={basePath}>{text(c.buttonText)}</ActionLink></div> : null}
        </div>
        {!items.length && text(c.emptyText) ? <p className="mt-8 rounded-lg border border-black/10 bg-white p-6 leading-8 text-slate-600">{text(c.emptyText)}</p> : null}
        <div className="tenant-card-grid mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {items.map((item, index) => <article key={`${text(item.title) || text(item.name)}-${index}`} className="overflow-hidden rounded-3xl border border-black/10 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl">{text(item.image) ? typeof item.imageSegment === 'number' && item.imageSegment >= 0 && item.imageSegment <= 3 ? <div className="tenant-card-image-strip"><img src={text(item.image)} alt={text(item.imageAlt) || text(item.title)} loading="lazy" decoding="async" style={{ transform: `translate(-${item.imageSegment * 25}%, -50%)` }} /></div> : <img src={text(item.image)} alt={text(item.imageAlt) || text(item.title) || text(item.name)} loading="lazy" decoding="async" className="aspect-[16/10] w-full bg-slate-100 object-cover" /> : null}<div className="tenant-card-body p-6">{text(item.marker) || section.settings?.numbered === true ? <span className="tenant-card-marker" aria-hidden="true">{text(item.marker) || String(index + 1).padStart(2, '0')}</span> : null}<div className="tenant-card-copy"><h3 className="text-xl font-black">{text(item.title) || text(item.name)}</h3>{text(item.role) ? <p className="mt-1 text-sm font-bold" style={{ color: primary }}>{text(item.role)}</p> : null}{text(item.price) ? <p className="mt-2 text-2xl font-black" style={{ color: primary }}>{text(item.price)}</p> : null}<p className="mt-3 leading-7 text-slate-600">{text(item.description) || text(item.text)}</p>{text(item.href) ? <div className="mt-5"><ActionLink href={text(item.href)} primary={primary} basePath={basePath}>{text(item.buttonText) || 'Learn more'}</ActionLink></div> : null}</div></div></article>)}
        </div>
      </section>
    );
  }

  if (section.type === 'products') {
    const items = list(c.items);
    return <section className="mx-auto max-w-7xl px-5 py-14 sm:px-6">{text(c.title) ? <h2 className="text-3xl font-black">{text(c.title)}</h2> : null}<div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map((item, index) => <article key={`${text(item.name)}-${index}`} className="overflow-hidden rounded-3xl border border-black/10 bg-white shadow-sm">{text(item.image) ? <img src={text(item.image)} alt={text(item.imageAlt) || text(item.name)} loading="lazy" decoding="async" className="aspect-square w-full object-contain" /> : null}<div className="p-5"><h3 className="text-lg font-black">{text(item.name)}</h3>{text(item.description) ? <p className="mt-2 text-sm leading-6 text-slate-600">{text(item.description)}</p> : null}{text(item.price) ? <p className="mt-3 text-lg font-black" style={{ color: primary }}>{text(item.price)}</p> : null}<TenantAddToBag product={{ name: text(item.name), href: text(item.href), price: text(item.price), image: text(item.image), description: text(item.description) }} />{text(item.href) ? <div className="mt-4"><ActionLink href={text(item.href)} primary={primary} basePath={basePath} eventName="product_click">{text(item.buttonText) || 'View product'}</ActionLink></div> : null}</div></article>)}</div></section>;
  }

  if (section.type === 'testimonial') {
    return <section className="mx-auto max-w-4xl px-5 py-14 text-center sm:px-6"><blockquote className="text-2xl font-bold leading-10">“{text(c.quote)}”</blockquote>{text(c.author) ? <p className="mt-4 font-black" style={{ color: primary }}>{text(c.author)}</p> : null}</section>;
  }

  if (section.type === 'stats') {
    const items = list(c.items);
    const stats = items.length
      ? items.map((item, index) => ({ key: text(item.label) || `stat-${index}`, label: text(item.label), value: item.value }))
      : Object.entries(c).filter(([key]) => !['claimKey', 'title', 'text', 'items'].includes(key)).map(([key, value]) => ({ key, label: key.replace(/([A-Z])/g, ' $1'), value }));
    return <section className="mx-auto grid max-w-6xl gap-4 px-5 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">{stats.slice(0, 8).map((stat) => <div key={stat.key} className="rounded-2xl border border-black/10 bg-white p-6 text-center"><p className="text-3xl font-black" style={{ color: primary }}>{String(stat.value ?? '')}</p><p className="mt-2 text-sm font-bold capitalize text-slate-500">{stat.label}</p></div>)}</section>;
  }

  if (section.type === 'gallery') {
    const items = list(c.items);
    return <section className="mx-auto max-w-7xl px-5 py-14 sm:px-6">{text(c.title) ? <h2 className="mb-8 text-3xl font-black">{text(c.title)}</h2> : null}<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map((item, index) => text(item.image) ? <img key={`${text(item.image)}-${index}`} src={text(item.image)} alt={text(item.alt) || text(item.title) || `Gallery image ${index + 1}`} loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-2xl bg-slate-100 object-cover" /> : null)}</div></section>;
  }

  if (section.type === 'image') {
    return <section className="mx-auto max-w-6xl px-5 py-12 sm:px-6">{text(c.image) ? <img src={text(c.image)} alt={text(c.alt) || text(c.title)} className="max-h-[680px] w-full rounded-3xl object-cover" /> : null}{text(c.caption) ? <p className="mt-3 text-center text-sm text-slate-500">{text(c.caption)}</p> : null}</section>;
  }

  if (section.type === 'video') {
    const url = text(c.url);
    const poster = text(c.poster);
    const autoplay = section.settings?.autoplay === true;
    // Portrait films (phone-shot commercials, 9:16) get a frame shaped like
    // the film itself, centred and height-capped — never a landscape box the
    // film pillarboxes inside. Opt in per section: settings.frame = 'portrait'.
    // The section's call-to-action renders ABOVE the film, as page chrome
    // (owner directive, Dec 31, 2026): the action sits with the film in
    // the first viewport at the film's full size — the film is never
    // shrunk to lift a button that sat below it, and nothing is overlaid
    // on the film itself.
    const portrait = section.settings?.frame === 'portrait';
    return <section className="mx-auto max-w-5xl px-5 py-14 sm:px-6">{text(c.title) ? <h2 className="mb-6 text-3xl font-black">{text(c.title)}</h2> : null}{text(c.buttonText) ? <div className="mb-6 text-center"><ActionLink href={text(c.buttonHref) || '/contact'} primary={primary} basePath={basePath}>{text(c.buttonText)}</ActionLink></div> : null}{url ? <div className={portrait ? 'mx-auto aspect-[9/16] max-h-[82vh] w-full max-w-[430px] overflow-hidden rounded-3xl bg-black shadow-2xl ring-1 ring-black/10' : 'aspect-video overflow-hidden rounded-3xl bg-black'}>{url.includes('youtube.com') || url.includes('youtu.be') || url.includes('vimeo.com') ? <iframe src={url} className="h-full w-full" title={text(c.title) || 'Video'} allowFullScreen /> : <video src={url} controls autoPlay={autoplay} muted={autoplay} loop={autoplay} playsInline poster={poster || undefined} preload={poster ? 'metadata' : undefined} ref={autoplay ? (el: HTMLVideoElement | null) => { if (el) el.muted = true; } : undefined} className={portrait ? 'h-full w-full object-contain' : 'h-full w-full'} />}</div> : null}</section>;
  }

  if (section.type === 'invicta_demo') {
    // The interactive Invicta simulation — built for the Invicta product
    // page (apps/marketing/components/invicta/InvictaSimDemo) and wired
    // into the builder as an opt-in section so the builder-served
    // joininvicta.com homepage can carry it. No other tenant config uses
    // this type.
    return (
      <section {...narration} data-section-id={section.id} className="border-y border-amber-500/20 bg-black px-4 py-14">
        <div className="mx-auto max-w-6xl">
          <p className="text-sm font-black uppercase tracking-widest text-amber-400">{text(c.eyebrow) || 'Live demo'}</p>
          <h2 className="mt-2 text-3xl font-black text-white">{text(c.title) || 'Try it out for free'}</h2>
          {text(c.text) ? <p className="mt-3 max-w-3xl leading-7 text-slate-300">{text(c.text)}</p> : null}
          <div className="mt-8"><InvictaSimDemo /></div>
        </div>
      </section>
    );
  }

  if (section.type === 'faq') {
    const items = list(c.items);
    return <section {...narration} className="mx-auto max-w-4xl px-5 py-14 sm:px-6">{text(c.title) ? <h2 className="mb-6 text-3xl font-black">{text(c.title)}</h2> : null}<div className="space-y-3">{items.map((item, index) => <details key={`${text(item.question)}-${index}`} className="rounded-2xl border border-black/10 bg-white p-5"><summary className="cursor-pointer font-black">{text(item.question)}</summary><p className="mt-3 leading-7 text-slate-600">{text(item.answer)}</p></details>)}</div></section>;
  }

  if (section.type === 'cta') {
    return <section {...narration} className={`tenant-cta mx-auto max-w-6xl px-5 py-14 sm:px-6 ${text(c.image) ? 'relative isolate overflow-hidden' : ''}`} data-variant={variant} data-has-background={Boolean(text(c.image))}>{text(c.image) ? <img className="tenant-cta-background absolute inset-0 -z-10 h-full w-full object-cover" src={text(c.image)} alt={text(c.imageAlt)} /> : null}<div className="rounded-[2rem] px-8 py-14 text-center text-white shadow-xl" style={{ backgroundColor: text(c.image) ? 'rgba(0,0,0,0.65)' : primary }}>{text(c.eyebrow) ? <p className="tenant-cta-eyebrow text-xs font-bold uppercase tracking-[.3em]">{text(c.eyebrow)}</p> : null}<h2 className="mt-4 text-3xl font-black">{text(c.title)}</h2>{text(c.text) ? <p className="mx-auto mt-4 max-w-2xl text-white/85">{text(c.text)}</p> : null}{text(c.buttonText) ? <div className="mt-7"><ActionLink href={text(c.buttonHref) || '/contact'} primary={secondary} basePath={basePath}>{text(c.buttonText)}</ActionLink></div> : null}</div></section>;
  }

  if (section.type === 'booking') {
    const href = text(c.url) || text(c.bookingUrl);
    return <section className="mx-auto max-w-4xl px-5 py-14 text-center sm:px-6"><h2 className="text-3xl font-black">{text(c.title) || 'Book an appointment'}</h2>{text(c.text) ? <p className="mt-4 text-slate-600">{text(c.text)}</p> : null}{href ? <div className="mt-7"><ActionLink href={href} primary={primary} basePath={basePath} eventName="booking_click">{text(c.buttonText) || 'Book now'}</ActionLink></div> : null}</section>;
  }

  if (section.type === 'assessment') return <TenantAssessment content={c} accent={primary} basePath={basePath} />;
  if (section.type === 'journal') return <TenantJournal content={c} accent={primary} basePath={basePath} />;
  if (section.type === 'events') return <TenantEvents content={c} accent={primary} basePath={basePath} />;

  if (section.type === 'contact_form') {
    const fields = customFields(c.fields);
    return (
      <section {...narration} data-section-id={section.id}
        id={websiteId === LEGACY83_WEBSITE_ID && section.id === 'contact-form' ? 'contact-form' : undefined}
        className="mx-auto max-w-4xl px-5 py-14 sm:px-6">
        {fields.length
          ? <TenantCustomLeadForm accent={primary} title={text(c.title) || 'Send a message'} fields={fields} />
          : <><h2 className="mb-6 text-3xl font-black">{text(c.title) || 'Contact us'}</h2><TenantLeadForm accent={primary} /></>}
      </section>
    );
  }

  return null;
}

export function PublicTenantComposableSite({ site, pathname = '/', basePath = '', onNavigate }: { site: PublishedTenantSite; pathname?: string; basePath?: string; onNavigate?: (pathname: string) => void }) {
  const readOnly = useReadOnlyTenantPreview();
  const previewHeaders = useTenantRequestHeaders();
  const paulPublic = site.subdomain === 'paul' && !readOnly && !previewHeaders['X-Website-Preview-ID'] && !onNavigate;
  // Invicta (joininvicta.com) wears its own designed theme — molten gold on
  // deep black, phoenix-first — scoped by the .invicta-theme class and the
  // rules in invicta-theme.css. It never takes the light hero scheme: the
  // light scheme's gold-tinted wash is what made the site read beige.
  const isInvicta = site.subdomain === 'joininvicta';
  const scrollNarration = paulPublic;
  const savedConfig = applyLegacy83SandboxParity(site.id, site.subdomain, ensureComposableSiteConfig(site.config));
  const config = paulPublic ? applyPaulMarketingRequirements(savedConfig) : savedConfig;
  const path = normalizePageSlug(pathname);
  const page = config.pages?.find((candidate) => candidate.slug === path);
  if (!page) return <section role="status" className="p-8"><h1>Page not found</h1><p>This page is not available.</p><a href={hrefFor('/', basePath)}>Return to Home</a></section>;
  const primary = config.branding.primaryColor || '#7c3f58';
  const secondary = config.branding.secondaryColor || '#475569';
  const background = config.branding.backgroundColor || '#ffffff';
  const textColor = config.branding.textColor || '#0f172a';
  const navigation = (config.pages || []).filter((item) => item.showInNavigation !== false);
  const groupedIds = new Set(resolveSiteLinkGroups(config.navigationGroups, config.pages || []).flatMap(group => group.links.map(page => page.id)));
  const flatNavigation = navigation.filter(page => !groupedIds.has(page.id));
  const design = config.meta?.designPreferences ? readWebsiteDesign(config.meta.designPreferences) : null;
  const isLegacy83 = config.template.id === 'legacy83-premium';
  const premiumVersion = !isLegacy83 && config.meta?.designQuality === 'premium' && config.meta?.premiumTemplateVersion === 2;
  const preferredScheme = (config.meta?.designPreferences as Record<string, unknown> | undefined)?.heroScheme;
  const heroScheme = isInvicta ? undefined : (preferredScheme === 'light' || (premiumVersion && preferredScheme !== 'brand' && ['retail', 'botanical', 'modern', 'minimal'].includes(design?.template || '')) ? 'light' : undefined);
  const fontFamily = (name: string | undefined, fallback: string) =>
    name && /^[\p{L}\p{N} -]{1,60}$/u.test(name) ? `"${name}", ${fallback}` : fallback;
  const radiusMap: Record<string, string> = { none: '0px', sm: '4px', md: '8px', lg: '12px', xl: '18px', full: '24px' };
  const templateStyle = config.template.style || {};
  const premiumTypography = premiumVersion ? {
    '--tenant-heading-font': fontFamily(config.template.fonts?.heading, templateStyle.headingStyle === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif'),
    '--tenant-body-font': fontFamily(config.template.fonts?.body, 'system-ui, sans-serif'),
    '--tenant-design-radius': radiusMap[templateStyle.borderRadius] || '8px',
  } : {};
  const savedFontUrl = config.template.fonts?.googleFontsUrl;
  let fontStylesheet: string | undefined;
  if (premiumVersion && savedFontUrl) {
    try {
      const url = new URL(savedFontUrl);
      if (url.origin === 'https://fonts.googleapis.com' && url.pathname === '/css2' && !url.username && !url.password && url.searchParams.has('family')) fontStylesheet = url.href;
    } catch { /* Invalid legacy font URLs fall back to the local font stack. */ }
  }
  const legacy83Schedule = site.id === LEGACY83_WEBSITE_ID && site.subdomain === 'legacy83' && config.pages?.some(item => item.slug === '/schedule-a-call');
  function navigateDraft(event: MouseEvent<HTMLDivElement>) {
    if (!onNavigate || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element).closest('a');
    const href = anchor?.getAttribute('href');
    const target = (config.pages || []).find((item) => hrefFor(item.slug, basePath) === href);
    if (!target) return;
    event.preventDefault();
    onNavigate(target.slug);
  }

  // Keep the imported Curvature collection visual and shoppable without changing other tenants.
  if (site.subdomain === 'meri-gold-round') {
    return <div onClickCapture={onNavigate ? navigateDraft : undefined}><WellnessStorefront site={{ ...site, config }} pathname={path} basePath={basePath}>
      {page.sections.map((section, index) => <TenantSectionBoundary key={`${site.id}:${page.slug}:${section.id}`} sectionId={section.id}><Section section={section} websiteId={site.id} businessName={site.siteName} scrollNarration={scrollNarration} isPageHeading={index === page.sections.findIndex(item => item.type === 'hero' && item.visible !== false)} primary={primary} secondary={secondary} basePath={basePath} /></TenantSectionBoundary>)}
    </WellnessStorefront>{site.parisEnabled ? <TenantParis key={site.id} business={site.siteName} accent={primary} basePath={basePath} /> : null}</div>;
  }

  // The tenant's own Organization schema, built from its own published
  // contact facts — the platform's Elevate schema is never emitted on a
  // tenant host (see the marketing root layout), so a tenant site carries
  // its own name and address in its metadata, and no one else's.
  const tenantJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: site.siteName,
  };
  if (text(config.contact?.email)) tenantJsonLd.email = text(config.contact?.email);
  if (text(config.contact?.phone)) tenantJsonLd.telephone = text(config.contact?.phone);
  if (text(config.contact?.address)) tenantJsonLd.address = text(config.contact?.address);

  return (
    <TenantCommerce site={{...site,config}} basePath={basePath}><div data-template={design?.template} data-density={design?.density} data-page={page.slug} data-design-quality={config.meta?.designQuality === 'premium' && !isLegacy83 ? 'premium' : undefined} data-hero-scheme={heroScheme} data-premium-version={premiumVersion ? '2' : undefined} data-design-system={premiumVersion ? config.template.id : undefined} data-card-style={premiumVersion ? templateStyle.cardStyle : undefined} data-spacing={premiumVersion ? templateStyle.spacing : undefined} data-invicta-theme={isInvicta ? 'phoenix' : undefined} onClickCapture={onNavigate ? navigateDraft : undefined} className={`min-h-screen antialiased ${design ? 'tenant-designed' : ''} ${isLegacy83 ? "legacy83-premium" : ""} ${isInvicta ? 'invicta-theme' : ''}`} style={{ backgroundColor: background, color: textColor, '--tenant-primary': primary, '--tenant-accent': config.branding.accentColor || secondary, '--tenant-paper': background, '--tenant-text': textColor, ...premiumTypography } as unknown as CSSProperties}>
      {fontStylesheet ? <link rel="stylesheet" href={fontStylesheet} /> : null}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(tenantJsonLd) }} />
      {config.homepage.announcement ? <div className="px-4 py-2 text-center text-sm font-black text-white" style={{ backgroundColor: primary }}>{config.homepage.announcement}</div> : null}
      {/* Real document links remain usable when client routing cannot complete. */}
      <header className="sticky top-0 z-20 border-b border-black/10 bg-white/95 shadow-sm backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-5 px-4 py-4 sm:px-6">
          <a href={hrefFor('/', basePath)} className="flex min-w-0 items-center gap-3 transition-opacity hover:opacity-80 max-sm:flex-[1_0_min(100%,16rem)]">{config.branding.logoImage ? <img src={config.branding.logoImage} alt={`${config.branding.logoText} logo`} className="h-12 w-auto max-w-44 shrink-0 object-contain" /> : null}<span className="truncate text-lg font-black" style={{ color: primary }}>{config.branding.logoText || site.siteName}</span></a>
          <nav aria-label="Main navigation" className="order-last flex w-full flex-wrap items-center gap-5 text-sm font-bold md:order-none md:w-auto">{flatNavigation.filter((item) => (item.slug !== '/contact' || legacy83Schedule) && !(legacy83Schedule && item.slug === '/schedule-a-call')).map((item) => <a key={item.id} href={hrefFor(item.slug, basePath)} className={item.slug === page.slug ? 'font-black' : 'text-slate-600 hover:text-slate-950'} style={item.slug === page.slug ? { color: primary } : undefined}>{item.navLabel || item.title}</a>)}<TenantGroupedLinks config={config} basePath={basePath} pathname={page.slug} /></nav>
          <TenantBagButton />{navigation.some((item) => item.slug === '/contact') ? <a href={paulPublic ? ELEVATE_TRAINING_APPLY : hrefFor(legacy83Schedule ? '/schedule-a-call' : '/contact', basePath)} className="shrink-0 whitespace-nowrap rounded-full px-5 py-2.5 text-sm font-black text-white shadow-sm transition-transform hover:-translate-y-0.5 max-sm:ml-auto" style={{ backgroundColor: primary }}>{paulPublic ? 'Apply for Training' : legacy83Schedule ? 'Schedule a Call' : text(config.meta?.headerCtaText) || 'Contact'}</a> : null}
        </div>
      </header>
      {paulPublic ? <PaulSponsorBanner /> : null}
      {isLegacy83 || design ? <div className={`tenant-mobile-menu ${isLegacy83 ? 'legacy83-mobile-menu' : ''}`}><details key={page.slug}><summary>{config.meta?.designQuality === 'premium' && !isLegacy83 ? 'Explore the website' : 'Menu'} <span aria-hidden="true">☰</span></summary><nav aria-label="Mobile navigation"><TenantGroupedLinks config={config} basePath={basePath} pathname={page.slug} mobile />{flatNavigation.map((item) => <a key={item.id} href={hrefFor(item.slug, basePath)} aria-current={item.slug === page.slug ? 'page' : undefined}>{item.navLabel || item.title}</a>)}</nav></details></div> : null}
      <main>{page.sections.map((section, index) => { const opening = index === page.sections.findIndex((item) => item.type === 'hero' && item.visible !== false); return <Fragment key={`${site.id}:${page.slug}:${section.id}`}><TenantSectionBoundary sectionId={section.id}><Section section={section} websiteId={site.id} businessName={site.siteName} scrollNarration={scrollNarration} isPageHeading={opening} primary={primary} secondary={secondary} basePath={basePath} /></TenantSectionBoundary>{paulPublic && opening && (page.slug === '/' || page.slug === '/recruiting') ? <PaulSponsoredTraining narrate={scrollNarration} /> : null}</Fragment>; })}</main>
      {site.parisEnabled ? <TenantParis key={site.id} business={site.siteName} accent={primary} basePath={basePath} /> : null}
      <TenantSiteFooter config={config} siteName={site.siteName} navigation={navigation} basePath={basePath} pathname={page.slug} />
    </div></TenantCommerce>
  );
}


