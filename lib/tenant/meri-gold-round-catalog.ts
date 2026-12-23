import type { TenantSiteProduct } from './site-types';

/**
 * Meri-Gold-Round canonical catalog overlay (Curvature Body Sculpting).
 *
 * The builder-owned site config carries the imported collection. This overlay
 * is the owner's canonical product data for the finished line: it corrects the
 * products whose finished label art and UPCs supersede the imported previews,
 * and it adds the products the import never carried (the four tea box & bag
 * sets, the glucomannan companion, and the 10 mL oil roll-on).
 *
 * Facts here are owner-confirmed only. Prices that the owner has not set are
 * left unset on purpose — never invent one. Label copy is label-level
 * disclosure only: no proportions, parts, batch weights, or method, ever.
 *
 * Stock counts live in MERI_STOCK below and nowhere else on the storefront.
 * A count of 0 renders the product Sold out and disables its bag button.
 * null means the owner has not entered a count yet; nothing renders.
 * The admin inventory tracker (apps/admin/app/store/meri-inventory) keeps the
 * movement ledger behind these counts.
 */

export const MERI_LABEL_ROOT = '/images/meri-gold-round/labels';

export const MERI_STOCK: Record<string, number | null> = {
  '/products/sip-and-shrink-tea-set': null,
  '/products/mint-glow-tea-set': null,
  '/products/citrus-detox-tea-set': null,
  '/products/vitality-cleanse-tea-set': null,
  '/products/glucomannan-companion': null,
  '/products/signature-body-oil-roll-on-10ml': null,
  '/products/meri-gold-round-signature-36-oil-wellness-blend': null,
  '/products/whipped-shea-butter-with-essential-oils': null,
  '/products/meri-gold-round-turmeric-glycerin-soap': null,
};

const TEA_SET_FORMAT =
  'Box & bag set: a box of tea bags plus a filled pouch of loose-leaf tea.';

const TEA_SETS: TenantSiteProduct[] = [
  {
    name: 'Sip & Shrink Tea — Box & Bag Set',
    href: '/products/sip-and-shrink-tea-set',
    price: '24.99',
    category: 'Botanical tea',
    upc: '884400019486',
    image: `${MERI_LABEL_ROOT}/tea-sip-and-shrink-front.svg`,
    imageAlt: 'Sip & Shrink tea finished front label',
    labelBackImage: `${MERI_LABEL_ROOT}/tea-sip-and-shrink-back.svg`,
    labelBackAlt: 'Sip & Shrink tea finished back label with ingredients and directions',
    description: `${TEA_SET_FORMAT} Supports metabolism and weight management. Follow the product label for ingredients, directions and cautions.`,
  },
  {
    name: 'Mint Glow Tea — Box & Bag Set',
    href: '/products/mint-glow-tea-set',
    price: '24.99',
    category: 'Botanical tea',
    upc: '884400378729',
    image: `${MERI_LABEL_ROOT}/tea-mint-glow-front.svg`,
    imageAlt: 'Mint Glow tea finished front label',
    labelBackImage: `${MERI_LABEL_ROOT}/tea-mint-glow-back.svg`,
    labelBackAlt: 'Mint Glow tea finished back label with ingredients and directions',
    description: `${TEA_SET_FORMAT} Low caffeine. Vegan, gluten-free, no sugar and no preservatives, as printed on the label. Follow the product label for ingredients and directions.`,
  },
  {
    name: 'Citrus Detox Tea — Box & Bag Set',
    href: '/products/citrus-detox-tea-set',
    price: '24.99',
    category: 'Botanical tea',
    upc: '884400384010',
    image: `${MERI_LABEL_ROOT}/tea-citrus-detox-front.svg`,
    imageAlt: 'Citrus Detox tea finished front label',
    labelBackImage: `${MERI_LABEL_ROOT}/tea-citrus-detox-back.svg`,
    labelBackAlt: 'Citrus Detox tea finished back label with ingredients and directions',
    description: `${TEA_SET_FORMAT} Follow the product label for ingredients, directions and the caffeine and ginseng caution.`,
  },
  {
    name: 'Vitality Cleanse Tea — Box & Bag Set',
    href: '/products/vitality-cleanse-tea-set',
    price: '24.99',
    category: 'Botanical tea',
    upc: '884400797179',
    image: `${MERI_LABEL_ROOT}/tea-vitality-cleanse-front.svg`,
    imageAlt: 'Vitality Cleanse tea finished front label',
    labelBackImage: `${MERI_LABEL_ROOT}/tea-vitality-cleanse-back.svg`,
    labelBackAlt: 'Vitality Cleanse tea finished back label with ingredients and directions',
    description: `${TEA_SET_FORMAT} Follow the product label for ingredients and the program directions.`,
  },
];

const GLUCOMANNAN: TenantSiteProduct = {
  name: 'Glucomannan Companion',
  href: '/products/glucomannan-companion',
  category: 'Botanical tea',
  description:
    'The companion to the Sip & Shrink system: glucomannan (konjac root fiber) powder. Directions: mix 1 g in a full glass of water 20–30 minutes before a meal, up to 3 times daily. Always take with plenty of water.',
  image: `${MERI_LABEL_ROOT}/tea-sip-and-shrink-front.svg`,
  imageAlt: 'Glucomannan companion to the Sip & Shrink system',
};

const OIL_10ML: TenantSiteProduct = {
  name: 'Meri-Gold-Round Signature Body Oil Roll-On — 10 mL',
  href: '/products/signature-body-oil-roll-on-10ml',
  category: 'Body & massage',
  upc: '197644094028',
  image: `${MERI_LABEL_ROOT}/oil-10ml-label.svg`,
  imageAlt: 'Meri-Gold-Round 10 mL body oil finished wraparound label',
  description:
    'The Meri-Gold-Round signature body oil in the 10 mL roll-on. Follow the product label for ingredients, directions and warnings.',
};

/** Corrections keyed by the imported products' existing hrefs. */
const OVERLAYS: Record<string, Partial<TenantSiteProduct>> = {
  '/products/meri-gold-round-signature-36-oil-wellness-blend': {
    image: `${MERI_LABEL_ROOT}/oil-50ml-label.svg`,
    imageAlt: 'Meri-Gold-Round 50 mL body oil finished wraparound label',
    upc: '884400286574',
  },
  '/products/whipped-shea-butter-with-essential-oils': {
    image: `${MERI_LABEL_ROOT}/shea-butter-label.svg`,
    imageAlt: 'Meri-Gold-Round shea body butter finished wraparound label',
    upc: '884400793508',
  },
  '/products/meri-gold-round-turmeric-glycerin-soap': {
    image: `${MERI_LABEL_ROOT}/soap-front.svg`,
    imageAlt: 'Meri-Gold-Round turmeric glycerin soap finished front label',
    labelBackImage: `${MERI_LABEL_ROOT}/soap-back.svg`,
    labelBackAlt: 'Meri-Gold-Round turmeric glycerin soap finished back label',
    upc: '198715662511',
  },
};

const ADDITIONS: TenantSiteProduct[] = [...TEA_SETS, GLUCOMANNAN, OIL_10ML];

/** The tracked line for the admin inventory tracker: name, UPC and set price. */
export const MERI_TRACKED_PRODUCTS: Array<{
  href: string;
  name: string;
  upc: string;
  salePriceCents: number | null;
}> = [
  { href: '/products/sip-and-shrink-tea-set', name: 'Sip & Shrink Tea — Box & Bag Set', upc: '884400019486', salePriceCents: 2499 },
  { href: '/products/mint-glow-tea-set', name: 'Mint Glow Tea — Box & Bag Set', upc: '884400378729', salePriceCents: 2499 },
  { href: '/products/citrus-detox-tea-set', name: 'Citrus Detox Tea — Box & Bag Set', upc: '884400384010', salePriceCents: 2499 },
  { href: '/products/vitality-cleanse-tea-set', name: 'Vitality Cleanse Tea — Box & Bag Set', upc: '884400797179', salePriceCents: 2499 },
  { href: '/products/meri-gold-round-signature-36-oil-wellness-blend', name: 'Meri-Gold-Round Signature Body Oil Roll-On — 50 mL', upc: '884400286574', salePriceCents: 4500 },
  { href: '/products/signature-body-oil-roll-on-10ml', name: 'Meri-Gold-Round Signature Body Oil Roll-On — 10 mL', upc: '197644094028', salePriceCents: null },
  { href: '/products/whipped-shea-butter-with-essential-oils', name: 'Meri-Gold-Round Shea Body Butter', upc: '884400793508', salePriceCents: 3500 },
  { href: '/products/meri-gold-round-turmeric-glycerin-soap', name: 'Meri-Gold-Round Turmeric Glycerin Soap', upc: '198715662511', salePriceCents: 1299 },
  { href: '/products/glucomannan-companion', name: 'Glucomannan Companion', upc: '', salePriceCents: null },
];

export function meriCatalogProductForHref(href: string): TenantSiteProduct | undefined {
  return ADDITIONS.find((product) => product.href === href);
}

function withStock(product: TenantSiteProduct): TenantSiteProduct {
  if (!product.href || !(product.href in MERI_STOCK)) return product;
  return { ...product, stockCount: MERI_STOCK[product.href] };
}

/**
 * Merge the canonical catalog into the builder-owned product list.
 * Imported products keep their order, prices and copy; matched products gain
 * their finished label art and UPC; canonical additions are appended.
 */
export function applyMeriGoldRoundCatalog(products: TenantSiteProduct[]): TenantSiteProduct[] {
  const merged = products.map((product) => {
    const overlay = product.href ? OVERLAYS[product.href] : undefined;
    return withStock(overlay ? { ...product, ...overlay } : product);
  });
  const known = new Set(merged.map((product) => product.href));
  for (const addition of ADDITIONS) {
    if (!known.has(addition.href)) merged.push(withStock({ ...addition }));
  }
  return merged;
}

/** True when an image URL is one of the superseded packaging design previews. */
export function isSupersededMeriPreview(image: string | undefined): boolean {
  return typeof image === 'string' && image.includes('packaging-preview');
}
