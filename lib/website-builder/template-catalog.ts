import { TEMPLATE_DESIGNS } from '@/lib/templates/designs';
import type { WebsiteDesignChoices } from './design-choices';

/**
 * The Website Builder template catalog — our own template library,
 * first-class entries a customer can browse, preview, and start from.
 *
 * A catalog entry is a summary: everything the gallery needs to show
 * (name, industry, style, "Good for", the design system and palette
 * behind it, its page list) without carrying the authored pages
 * themselves. The full authored content lives server-side in
 * lib/website-builder/templates/ and is turned into a real draft by
 * lib/website-builder/template-build.ts through the same composition
 * and publish engine every generated site uses.
 *
 * Sample content rule (owner order): a template's sample business is
 * template content. It is written fully and realistically for the
 * industry, it is only ever presented inside the template preview as
 * a sample, and the moment a customer starts from a template the
 * draft is stamped as sample content awaiting their real details —
 * the interview and claims steps replace it with their own verified
 * material. A template's sample business is never presented as a
 * real business anywhere else.
 *
 * Marketplace readiness (Phase 2, owner order Dec 31, 2026): the
 * `listing` fields below are the marketplace extension point. Phase 1
 * ships platform-authored templates with `listing.status: 'platform'`
 * and no price; a Phase 2 marketplace listing (a creator, a price in
 * cents, a sales state) attaches to the same entry without changing
 * the catalog's shape, and delivery runs through the same
 * use-template engine path as a free template start.
 */

export type TemplateFormat = 'services' | 'booking' | 'store' | 'portfolio' | 'nonprofit' | 'business';

export type TemplateListing = {
  /** Who authored the template. Phase 1: the platform itself. */
  creatorId: string;
  creatorName: string;
  /** Sale price in cents; null means the template is not for sale
   * (platform templates are included with the builder). */
  priceCents: number | null;
  /** 'platform' = included platform template. Phase 2 adds creator
   * marketplace states ('listed' | 'sold' | 'delisted') here. */
  status: 'platform';
};

export type WebsiteTemplateSummary = {
  id: string;
  /** Display name, e.g. "Cleaning Service". */
  name: string;
  /** Wix-manner style tag, e.g. "(Clean)". */
  styleTag: string;
  /** Gallery tab this template files under. */
  industry: string;
  industryLabel: string;
  format: TemplateFormat;
  formatLabel: string;
  /** The "Good for" line shown on the card and the preview. */
  goodFor: string;
  description: string;
  /** lib/templates/designs.ts design system the template is dressed in. */
  designSystemId: string;
  /** lib/website-builder/design-choices.ts template the design picker
   * starts from when this template's site is edited. */
  designChoiceId: string;
  /** The fictional business the template's sample content is written
   * for. Clearly a sample; replaced by the customer's real business. */
  sampleBusinessName: string;
  /** The short brand form the sample copy uses ("BrightNest" for
   * "BrightNest Cleaning Co.") — swapped alongside the full name
   * when a customer starts from the template with their own name. */
  sampleBrandShort?: string;
  tagline: string;
  /** Home-page hero copy, used by the gallery's framed preview. */
  heroTitle: string;
  heroText: string;
  /** Original editorial sample photography for the gallery only. */
  previewImage: string;
  heroLayout: WebsiteDesignChoices['layout'];
  heroScheme: 'light' | 'brand';
  /** The pages the template includes, in navigation order. */
  pages: Array<{ slug: string; title: string }>;
  /** What the preview lists as included: pages, sections, features. */
  includes: string[];
  listing: TemplateListing;
};

export const TEMPLATE_INDUSTRIES: Array<{ id: string; label: string }> = [
  { id: 'home-services', label: 'Home Services' },
  { id: 'beauty-grooming', label: 'Beauty & Grooming' },
  { id: 'food-drink', label: 'Food & Drink' },
  { id: 'health-fitness', label: 'Health & Fitness' },
  { id: 'community-nonprofit', label: 'Community & Nonprofit' },
  { id: 'business-services', label: 'Business Services' },
  { id: 'retail-shops', label: 'Retail & Shops' },
  { id: 'creative', label: 'Creative' },
];

const platformListing: TemplateListing = { creatorId: 'elevate-platform', creatorName: 'Elevate', priceCents: null, status: 'platform' };

export const TEMPLATE_CATALOG: WebsiteTemplateSummary[] = [
  {
    id: 'cleaning-service',
    previewImage: '/images/website-templates/cleaning-service.webp',
    heroLayout: 'split',
    heroScheme: 'light',
    name: 'Cleaning Service',
    styleTag: '(Clean)',
    industry: 'home-services',
    industryLabel: 'Home Services',
    format: 'booking',
    formatLabel: 'Services & Booking',
    goodFor: 'House cleaning companies, maid services, move-out and recurring-cleaning crews.',
    description: 'A bright, trustworthy site for a cleaning company: services up front, simple flat-rate pricing, proof from happy homeowners, and a booking path on every page.',
    designSystemId: 'healthcare',
    designChoiceId: 'modern',
    sampleBusinessName: 'BrightNest Cleaning Co.',
    sampleBrandShort: 'BrightNest',
    tagline: 'A cleaner home, without the chore.',
    heroTitle: 'A spotless home, booked in minutes',
    heroText: 'Recurring, deep, and move-out cleaning by a vetted local team — flat-rate pricing, eco-friendly products, and a happiness guarantee on every visit.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/pricing', title: 'Pricing' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Service cards with flat-rate pricing', 'How-it-works steps', 'Homeowner testimonials', 'Photo gallery', 'Booking call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'barber-shop',
    previewImage: '/images/website-templates/barber-shop.webp',
    heroLayout: 'cover',
    heroScheme: 'brand',
    name: 'Barber Shop',
    styleTag: '(Bold)',
    industry: 'beauty-grooming',
    industryLabel: 'Beauty & Grooming',
    format: 'booking',
    formatLabel: 'Services & Booking',
    goodFor: 'Barbershops, grooming lounges, and chair-rental shops that live on appointments.',
    description: 'High-contrast and confident: a price list that reads like a menu, services with chair time, and booking front and center — built for walk-ins who become regulars.',
    designSystemId: 'bold-energy',
    designChoiceId: 'creative',
    sampleBusinessName: 'Sharp Line Barbers',
    sampleBrandShort: 'Sharp Line',
    tagline: 'Sharp cuts. Zero wait.',
    heroTitle: 'Look sharp. Book in thirty seconds.',
    heroText: 'Precision cuts, skin fades, and hot-towel shaves from barbers who know your name by the second visit. Walk-ins welcome, appointments preferred.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/book', title: 'Book a Chair' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Service menu with prices and chair time', 'Booking page', 'Shop gallery', 'Regulars’ testimonials', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'beauty-salon-spa',
    previewImage: '/images/website-templates/beauty-salon-spa.webp',
    heroLayout: 'editorial',
    heroScheme: 'light',
    name: 'Beauty Salon & Spa',
    styleTag: '(Elegant)',
    industry: 'beauty-grooming',
    industryLabel: 'Beauty & Grooming',
    format: 'booking',
    formatLabel: 'Services & Booking',
    goodFor: 'Hair salons, day spas, estheticians, and nail studios selling calm as much as services.',
    description: 'Editorial and unhurried: services written like a spa menu, stylists introduced through their craft, and booking woven through every page without ever raising its voice.',
    designSystemId: 'professional',
    designChoiceId: 'botanical',
    sampleBusinessName: 'Velvet Rose Salon & Spa',
    sampleBrandShort: 'Velvet Rose',
    tagline: 'Unhurried beauty, expertly done.',
    heroTitle: 'Leave lighter than you came in',
    heroText: 'Hair, skin, and nail care in a calm, light-filled studio — senior stylists, honest pricing, and appointments that start on time.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/book', title: 'Book a Visit' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Spa-menu service list with pricing', 'Booking page', 'Studio gallery', 'Guest testimonials', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'hvac-home-services',
    previewImage: '/images/website-templates/hvac-home-services.webp',
    heroLayout: 'split',
    heroScheme: 'brand',
    name: 'HVAC & Home Services',
    styleTag: '(Professional)',
    industry: 'home-services',
    industryLabel: 'Home Services',
    format: 'services',
    formatLabel: 'Services',
    goodFor: 'HVAC companies, plumbers, electricians, and home-service crews that run on trust and response time.',
    description: 'Rugged, direct, and reassuring: emergency service up top, maintenance plans priced in plain numbers, and the kind of detail that makes a homeowner call you first.',
    designSystemId: 'industrial',
    designChoiceId: 'modern',
    sampleBusinessName: 'Comfort Air Heating & Cooling',
    sampleBrandShort: 'Comfort Air',
    tagline: 'Comfort restored, day or night.',
    heroTitle: 'No heat? No cool? We answer fast.',
    heroText: 'Same-day repairs, honest flat-rate quotes, and maintenance plans that keep small problems small — from a licensed local crew.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/pricing', title: 'Plans & Pricing' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Service list with response times', 'Maintenance plan pricing', 'Homeowner testimonials', 'Work gallery', 'Emergency call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'restaurant-food',
    previewImage: '/images/website-templates/restaurant-food.webp',
    heroLayout: 'cover',
    heroScheme: 'brand',
    name: 'Restaurant & Food',
    styleTag: '(Warm)',
    industry: 'food-drink',
    industryLabel: 'Food & Drink',
    format: 'booking',
    formatLabel: 'Menus & Reservations',
    goodFor: 'Restaurants, cafés, bakeries, food trucks with a home base, and caterers.',
    description: 'Warm and appetizing: the menu is the hero, the story is short, and reservations are never more than one tap away. Built to make people hungry and then make booking easy.',
    designSystemId: 'warm-community',
    designChoiceId: 'botanical',
    sampleBusinessName: 'Ember & Oak Kitchen',
    sampleBrandShort: 'Ember & Oak',
    tagline: 'Wood-fired, family-run.',
    heroTitle: 'Dinner, the way it should taste',
    heroText: 'Wood-fired plates, a short seasonal menu, and a dining room that feels like Sunday at your grandmother’s — if she had a pizza oven.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/menu', title: 'Menu' },
      { slug: '/about', title: 'About' },
      { slug: '/book', title: 'Reservations' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Full menu with prices', 'Reservation page', 'Food gallery', 'Guest testimonials', 'Private-event call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'nonprofit-community',
    previewImage: '/images/website-templates/nonprofit-community.webp',
    heroLayout: 'cover',
    heroScheme: 'light',
    name: 'Nonprofit & Community',
    styleTag: '(Bold)',
    industry: 'community-nonprofit',
    industryLabel: 'Community & Nonprofit',
    format: 'nonprofit',
    formatLabel: 'Nonprofit',
    goodFor: 'Nonprofits, foundations, churches, and community programs that recruit donors and volunteers.',
    description: 'Direct and mission-first: programs described by who they change, giving levels in plain amounts, and a volunteer path beside the donate button on every page.',
    designSystemId: 'bold-energy',
    designChoiceId: 'executive',
    sampleBusinessName: 'Rise Together Foundation',
    sampleBrandShort: 'Rise Together',
    tagline: 'Neighbors lifting neighbors.',
    heroTitle: 'Stronger blocks build stronger cities',
    heroText: 'We connect families on our blocks with food, mentoring, and a hand up — and we publish exactly where every dollar goes.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/programs', title: 'Programs' },
      { slug: '/about', title: 'About' },
      { slug: '/give', title: 'Ways to Give' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Program pages with outcomes', 'Giving levels with plain amounts', 'Impact numbers', 'Community gallery', 'Volunteer call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'business-consulting',
    previewImage: '/images/website-templates/business-consulting.webp',
    heroLayout: 'split',
    heroScheme: 'light',
    name: 'Business Consulting',
    styleTag: '(Modern)',
    industry: 'business-services',
    industryLabel: 'Business Services',
    format: 'business',
    formatLabel: 'Business',
    goodFor: 'Consultants, coaches, agencies, and professional firms that sell expertise by the engagement.',
    description: 'Crisp and credible: services framed as outcomes, engagements priced as retainers, and a discovery-call path that respects a busy buyer’s time.',
    designSystemId: 'modern-tech',
    designChoiceId: 'modern',
    sampleBusinessName: 'NorthPeak Business Consulting',
    sampleBrandShort: 'NorthPeak',
    tagline: 'Clear plans. Measurable growth.',
    heroTitle: 'Grow the business you meant to build',
    heroText: 'Strategy, operations, and financial clarity for owners doing $500K–$10M — engagements scoped in weeks, measured in numbers, not slide decks.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/pricing', title: 'Engagements' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Outcome-framed service list', 'Retainer and engagement pricing', 'Client results', 'FAQ for buyers', 'Discovery-call call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'fitness-wellness',
    previewImage: '/images/website-templates/fitness-wellness.webp',
    heroLayout: 'editorial',
    heroScheme: 'light',
    name: 'Fitness & Wellness',
    styleTag: '(Dynamic)',
    industry: 'health-fitness',
    industryLabel: 'Health & Fitness',
    format: 'booking',
    formatLabel: 'Classes & Memberships',
    goodFor: 'Gyms, studios, personal trainers, and wellness coaches who sell memberships and classes.',
    description: 'Energetic without shouting: classes described by who they’re for, memberships priced in three clean tiers, and a free-first-class offer doing the persuading.',
    designSystemId: 'industrial',
    designChoiceId: 'creative',
    sampleBusinessName: 'IronWorks Fitness Studio',
    sampleBrandShort: 'IronWorks',
    tagline: 'Strong is a habit.',
    heroTitle: 'Your first class is on us',
    heroText: 'Small-group strength and conditioning with coaches who program every session — no mirrors-and-machines anonymity, no year-long lock-in.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/services', title: 'Classes' },
      { slug: '/about', title: 'About' },
      { slug: '/pricing', title: 'Memberships' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Class list with levels', 'Three-tier membership pricing', 'Member testimonials', 'Studio gallery', 'Free-class call to action', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'retail-store',
    previewImage: '/images/website-templates/retail-store.webp',
    heroLayout: 'cover',
    heroScheme: 'light',
    name: 'Retail Store',
    styleTag: '(Bright)',
    industry: 'retail-shops',
    industryLabel: 'Retail & Shops',
    format: 'store',
    formatLabel: 'Store',
    goodFor: 'Boutiques, home-goods shops, makers, and any store that wants its shelves online.',
    description: 'Bright and shoppable: products on the home page, collections that read like departments, and store details — hours, pickup, returns — answered before they’re asked.',
    designSystemId: 'startup',
    designChoiceId: 'retail',
    sampleBusinessName: 'Juniper & Co. Home Goods',
    sampleBrandShort: 'Juniper & Co.',
    tagline: 'Useful things, beautifully made.',
    heroTitle: 'A home that works as good as it looks',
    heroText: 'Small-batch home goods from independent makers — kitchen, bath, and table — shipped in two days or ready for pickup this afternoon.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/shop', title: 'Shop' },
      { slug: '/about', title: 'About' },
      { slug: '/services', title: 'Services' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Product grid with prices', 'Shop page wired to the store catalog', 'Maker story', 'Customer testimonials', 'Pickup and returns FAQ', 'Contact form'],
    listing: platformListing,
  },
  {
    id: 'creative-portfolio',
    previewImage: '/images/website-templates/creative-portfolio.webp',
    heroLayout: 'editorial',
    heroScheme: 'light',
    name: 'Creative Portfolio',
    styleTag: '(Minimalist)',
    industry: 'creative',
    industryLabel: 'Creative',
    format: 'portfolio',
    formatLabel: 'Portfolio',
    goodFor: 'Designers, photographers, studios, and freelancers whose work should do the talking.',
    description: 'Quiet and confident: the work fills the frame, services stay to one page, and every project ends with the same simple question — want one like it?',
    designSystemId: 'modern-tech',
    designChoiceId: 'minimal',
    sampleBusinessName: 'Studio Maren',
    tagline: 'Brand & web design, quietly bold.',
    heroTitle: 'Design that earns its keep',
    heroText: 'Brand identities and websites for small companies with big standards — designed slowly, built carefully, measured by what they do for the business.',
    pages: [
      { slug: '/', title: 'Home' },
      { slug: '/work', title: 'Work' },
      { slug: '/services', title: 'Services' },
      { slug: '/about', title: 'About' },
      { slug: '/contact', title: 'Contact' },
    ],
    includes: ['5 pages', 'Full-frame work gallery', 'Service list with starting prices', 'Client testimonials', 'Process steps', 'Project-inquiry call to action', 'Contact form'],
    listing: platformListing,
  },
];

export const TEMPLATE_BY_ID = new Map(TEMPLATE_CATALOG.map((template) => [template.id, template]));

export function getTemplateSummary(id: string): WebsiteTemplateSummary | undefined {
  return TEMPLATE_BY_ID.get(id);
}

/** Palette + typography a gallery preview paints with, straight from
 * the design system the template is dressed in. */
export function templateDesign(id: string) {
  const summary = TEMPLATE_BY_ID.get(id);
  if (!summary) return undefined;
  return TEMPLATE_DESIGNS.find((design) => design.id === summary.designSystemId);
}
