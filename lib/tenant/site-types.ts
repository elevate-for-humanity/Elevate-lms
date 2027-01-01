export type TenantSiteSocialIcon = 'facebook' | 'linkedin' | 'youtube' | 'instagram' | 'link';
export type TenantSiteSocialLink = { label: string; url: string; icon?: TenantSiteSocialIcon };

export type TenantSiteLinkGroup = { label: string; pageIds: string[] };

export type TenantSiteProduct = {
  name: string;
  /** Canonical persisted offer used to create checkout for this product. */
  offerId?: string;
  description?: string;
  price?: string;
  compareAtPrice?: string;
  image?: string;
  imageAlt?: string;
  href?: string;
  category?: string;
  badge?: string;
  /** UPC/EAN printed on the product label, shown on the product card and detail. */
  upc?: string;
  /**
   * Owner-maintained stock count for storefront display.
   * A number renders the count (0 renders Sold out and disables purchase);
   * null or undefined means the count has not been set yet and nothing renders.
   */
  stockCount?: number | null;
  /** Back-of-label artwork shown on the product detail view. */
  labelBackImage?: string;
  labelBackAlt?: string;
};

export type TenantSiteContact = {
  email?: string;
  phone?: string;
  address?: string;
  bookingUrl?: string;
  hours?: string[];
};

export type TenantSiteSectionType =
  | 'hero'
  | 'rich_text'
  | 'features'
  | 'services'
  | 'products'
  | 'testimonial'
  | 'stats'
  | 'gallery'
  | 'image'
  | 'video'
  | 'faq'
  | 'team'
  | 'pricing'
  | 'cta'
  | 'contact_form'
  | 'hiring_application'
  | 'cleaning_membership'
  | 'cleaning_booking'
  | 'cleaning_provider'
  | 'cleaning_offer'
  | 'booking'
  | 'assessment'
  | 'journal'
  | 'events'
  | 'invicta_demo';

export type TenantSiteSection = {
  id: string;
  type: TenantSiteSectionType;
  visible?: boolean;
  content: Record<string, unknown>;
  settings?: Record<string, unknown>;
};

export type TenantSitePage = {
  id: string;
  slug: string;
  title: string;
  navLabel?: string;
  showInNavigation?: boolean;
  seo?: {
    title?: string;
    description?: string;
    keywords?: string[];
    /** Reachable by link but excluded from search indexes and the sitemap. */
    noindex?: boolean;
  };
  sections: TenantSiteSection[];
};

export type TenantSiteClaim = {
  key: string;
  value: unknown;
  text?: string;
  source: string | null;
  verifiedAt: string | null;
  status: 'verified' | 'owner_attested' | 'owner_verification_required';
};

export type TenantSiteConfig = {
  schemaVersion?: 1 | 2;
  pages?: TenantSitePage[];
  template: {
    id: string;
    name: string;
    fonts?: { heading: string; body: string; googleFontsUrl?: string };
    colors?: Record<string, string>;
    style?: Record<string, string>;
  };
  branding: {
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    backgroundColor?: string;
    textColor?: string;
    logoText: string;
    tagline?: string;
    logoImage?: string;
  };
  homepage: {
    heroTitle: string;
    heroSubtitle: string;
    heroCtaText: string;
    heroCtaHref?: string;
    heroImage?: string;
    heroImageAlt?: string;
    announcement?: string;
    features: Array<{ title: string; description: string; image?: string }>;
  };
  programs: Array<{
    name: string;
    description: string;
    duration?: string;
    level?: string;
    image?: string;
  }>;
  products?: TenantSiteProduct[];
  contact?: TenantSiteContact;
  stats?: {
    students?: number;
    completionRate?: string;
    employers?: number;
    rating?: string;
  };
  testimonial?: { quote: string; author: string };
  navigation: Array<{ label: string; href: string }>;
  navigationGroups?: TenantSiteLinkGroup[];
  footer: { showLogo?: boolean; layout?: 'stacked' | 'columns'; socialLinks?: TenantSiteSocialLink[]; showContactDetails?: boolean; description: string; contactEmail?: string; linkGroups?: TenantSiteLinkGroup[]; transparencySeal?: { imageUrl: string; href: string; alt: string } };
  seo?: { title: string; description: string; keywords?: string[] };
  claims?: TenantSiteClaim[];
  meta?: Record<string, unknown>;
};

export type PublishedTenantSite = {
  id: string;
  subdomain: string;
  siteName: string;
  organizationId: string | null;
  config: TenantSiteConfig;
  parisEnabled?: boolean;
};

