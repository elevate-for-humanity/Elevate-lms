import 'server-only';

import { buildDefaultSiteConfig, mergeSiteConfig } from '@/lib/tenant/default-site-config';
import { provisionTrialWebsite } from '@/lib/tenant/provision-trial-website';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { validatePublishQuality } from '@/lib/website-builder/publish-qa';
import { loadVerifiedWebsiteClaims } from '@/lib/tenant/website-claims';
import { tenantPublicSiteUrl } from '@/lib/tenant/public-site-url';
import { HUB } from '@/lib/prestige-elevation/hub';
import type { TenantSiteConfig, TenantSitePage } from '@/lib/tenant/site-types';
import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';

export const HUB_SITE_SUBDOMAIN = 'prestige-elevation-hub';
export const HUB_SITE_ORGANIZATION_SLUG = 'prestige-elevation-hub';
export const HUB_SITE_IMAGE = '/images/partners/prestige-elevation/official-portfolio-2026.jpg';
export const HUB_BARBER_IMAGE = '/images/courses/prestige-barbering.webp';

const MAIN_BOOKING_ROOMS_URL = 'https://www.elevateforhumanity.org/prestige-elevation/rooms';
const MAIN_BOOKING_SERVICES_URL = 'https://www.elevateforhumanity.org/prestige-elevation/services';
const MAIN_BARBER_URL = 'https://www.elevateforhumanity.org/prestige-elevation/barber';

function page(input: TenantSitePage): TenantSitePage {
  return input;
}

export function buildHubSiteConfig(input: { operatorEmail?: string | null; operatorPhone?: string | null }): TenantSiteConfig {
  const base = buildDefaultSiteConfig({
    organizationName: HUB.name,
    organizationType: 'Coworking and training hub',
    industry: 'Coworking',
    contactEmail: input.operatorEmail ?? undefined,
  });

  const address = `${HUB.addressLines[0]}, ${HUB.addressLines[1]}`;
  const pages: TenantSitePage[] = [
    page({
      id: 'hub_home',
      slug: '/',
      title: 'Prestige Elevation Hub',
      navLabel: 'Home',
      showInNavigation: true,
      seo: {
        title: 'Prestige Elevation Hub | Coworking, services and training in Indianapolis',
        description: 'Book coworking rooms and client service appointments at the Prestige Elevation Hub, Elevate for Humanity’s downtown Indianapolis coworking and training space.',
        keywords: ['Prestige Elevation Hub', 'coworking Indianapolis', 'room booking', 'barber training'],
      },
      sections: [
        {
          id: 'hub_home_hero',
          type: 'hero',
          visible: true,
          content: {
            eyebrow: 'Elevate for Humanity · Downtown Indianapolis',
            title: 'A working hub for business, training and client services',
            text: `The Prestige Elevation Hub is Elevate for Humanity’s coworking space at ${address}. Book a room, reserve a client service appointment, and connect with the team running the space day to day.`,
            buttonText: 'Book the hub',
            buttonHref: '/book',
            secondaryButtonText: 'Contact the hub',
            secondaryButtonHref: '/contact',
            image: HUB_SITE_IMAGE,
            imageAlt: 'Prestige Elevation coworking and training space',
          },
          settings: {},
        },
        {
          id: 'hub_home_ways',
          type: 'features',
          visible: true,
          content: {
            title: 'Three ways to use the hub',
            text: 'Every booking starts from the live hub configuration, so the rooms, services, providers and times you see are the ones the operator has actually published.',
            items: [
              {
                title: 'Book a coworking room',
                description: 'Reserve one of the hub’s configured coworking rooms for meetings, work sessions and small events.',
                href: '/book',
                buttonText: 'See room booking',
              },
              {
                title: 'Book a client service',
                description: 'Choose a published service, a provider who offers it, and one of that provider’s real availability windows.',
                href: '/book',
                buttonText: 'See service booking',
              },
              {
                title: 'Visit Prestige Barber and Beauty',
                description: 'The hub is also home to Prestige Barber and Beauty, where barbering and cosmetology apprentices train with real clients.',
                href: '/about',
                buttonText: 'About the hub',
              },
            ],
          },
          settings: {},
        },
        {
          id: 'hub_home_story',
          type: 'rich_text',
          visible: true,
          content: {
            title: 'Part of Elevate for Humanity',
            text: 'The hub presents Elevate for Humanity in person: a workforce training and apprenticeship platform whose students learn by doing real work with real clients. The coworking rooms, service appointments and training activity share one address and one operations team.',
            image: HUB_BARBER_IMAGE,
            imageAlt: 'Barber training at Prestige Elevation',
            buttonText: 'Book a room or service',
            buttonHref: '/book',
          },
          settings: { layout: 'split', imagePosition: 'right' },
        },
        {
          id: 'hub_home_location',
          type: 'rich_text',
          visible: true,
          content: {
            title: 'Downtown Indianapolis',
            text: `Find the hub at ${address}. Room and service booking is handled on Elevate for Humanity’s booking pages, which always show the current configured rooms, services, providers and prices before you pay.`,
            buttonText: 'Plan a visit',
            buttonHref: '/contact',
          },
          settings: {},
        },
        {
          id: 'hub_home_cta',
          type: 'cta',
          visible: true,
          content: {
            title: 'Ready to book time at the hub?',
            text: 'Start with the live booking pages. If the room or service you need is not listed yet, send the hub a message and the operator will follow up.',
            buttonText: 'Go to booking',
            buttonHref: '/book',
          },
          settings: {},
        },
      ],
    }),
    page({
      id: 'hub_book',
      slug: '/book',
      title: 'Book the Hub',
      navLabel: 'Book',
      showInNavigation: true,
      seo: {
        title: 'Book a Room or Service | Prestige Elevation Hub',
        description: 'Book coworking rooms and client service appointments at the Prestige Elevation Hub through Elevate for Humanity’s live booking pages.',
        keywords: ['book coworking room Indianapolis', 'book service appointment', 'Prestige Elevation Hub booking'],
      },
      sections: [
        {
          id: 'hub_book_hero',
          type: 'hero',
          visible: true,
          content: {
            eyebrow: 'Live booking',
            title: 'Book a room or a service appointment',
            text: 'The booking pages show only what the hub operator has configured and published — real rooms, real services, real provider availability, and pricing before checkout.',
            buttonText: 'Book a room',
            buttonHref: MAIN_BOOKING_ROOMS_URL,
            secondaryButtonText: 'Book a service',
            secondaryButtonHref: MAIN_BOOKING_SERVICES_URL,
            image: HUB_SITE_IMAGE,
            imageAlt: 'Prestige Elevation coworking rooms',
          },
          settings: {},
        },
        {
          id: 'hub_book_rooms',
          type: 'booking',
          visible: true,
          content: {
            title: 'Coworking rooms',
            text: 'Choose a room, a date and a start and end time. Pricing is calculated from the room’s published rates before you book.',
            bookingUrl: MAIN_BOOKING_ROOMS_URL,
            buttonText: 'Book a room',
          },
          settings: {},
        },
        {
          id: 'hub_book_services',
          type: 'booking',
          visible: true,
          content: {
            title: 'Client service appointments',
            text: 'Choose a service and a provider, then pick from the appointment times that provider actually offers.',
            bookingUrl: MAIN_BOOKING_SERVICES_URL,
            buttonText: 'Book a service',
          },
          settings: {},
        },
        {
          id: 'hub_book_barber',
          type: 'rich_text',
          visible: true,
          content: {
            title: 'Prestige Barber and Beauty',
            text: 'Barbering and cosmetology appointments at the hub are booked through the same service booking page. The barber page introduces the program and the people training there.',
            buttonText: 'Visit the barber page',
            buttonHref: MAIN_BARBER_URL,
          },
          settings: {},
        },
      ],
    }),
    page({
      id: 'hub_about',
      slug: '/about',
      title: 'About the Hub',
      navLabel: 'About',
      showInNavigation: true,
      seo: {
        title: 'About | Prestige Elevation Hub',
        description: 'The Prestige Elevation Hub is Elevate for Humanity’s coworking and training space at 120 East Market Street, Suite 560, Indianapolis.',
        keywords: ['Prestige Elevation Hub', 'Elevate for Humanity', 'coworking Indianapolis'],
      },
      sections: [
        {
          id: 'hub_about_hero',
          type: 'hero',
          visible: true,
          content: {
            eyebrow: 'About',
            title: 'Coworking space, training floor, front door',
            text: 'The Prestige Elevation Hub is where Elevate for Humanity’s coworking members, students, providers and visitors meet in downtown Indianapolis.',
            buttonText: 'Book the hub',
            buttonHref: '/book',
            image: HUB_SITE_IMAGE,
            imageAlt: 'Inside the Prestige Elevation Hub',
          },
          settings: {},
        },
        {
          id: 'hub_about_operations',
          type: 'features',
          visible: true,
          content: {
            title: 'Run day to day on site',
            text: 'The hub’s rooms, services, providers and availability are managed by its operator, so what is bookable online is what the team is ready to deliver.',
            items: [
              {
                title: 'Coworking rooms',
                description: 'Rooms for focused work, meetings and small gatherings, configured and priced by the hub operator.',
              },
              {
                title: 'Client services',
                description: 'Appointments with the hub’s students and providers, booked only inside the availability each provider sets.',
              },
              {
                title: 'Training in public',
                description: 'Prestige Barber and Beauty apprentices train at the hub with real clients, supervised through Elevate for Humanity.',
              },
            ],
          },
          settings: {},
        },
        {
          id: 'hub_about_elevate',
          type: 'rich_text',
          visible: true,
          content: {
            title: 'Elevate for Humanity',
            text: 'Elevate for Humanity is a workforce training and apprenticeship platform in Indianapolis. The hub is its physical home: the place employers, partners, students and neighbors can walk into.',
            buttonText: 'Contact the hub',
            buttonHref: '/contact',
          },
          settings: {},
        },
      ],
    }),
    page({
      id: 'hub_contact',
      slug: '/contact',
      title: 'Contact the Hub',
      navLabel: 'Contact',
      showInNavigation: true,
      seo: {
        title: 'Contact | Prestige Elevation Hub',
        description: 'Contact the Prestige Elevation Hub at 120 East Market Street, Suite 560, Indianapolis, IN 46204.',
        keywords: ['contact Prestige Elevation Hub', 'coworking Indianapolis contact'],
      },
      sections: [
        {
          id: 'hub_contact_hero',
          type: 'hero',
          visible: true,
          content: {
            eyebrow: 'Contact',
            title: 'Talk to the hub team',
            text: `Visit ${address}, or send a message below. The hub operator is notified when a lead comes in.`,
            buttonText: 'Book instead',
            buttonHref: '/book',
            image: HUB_SITE_IMAGE,
            imageAlt: 'Prestige Elevation Hub in downtown Indianapolis',
          },
          settings: {},
        },
        {
          id: 'hub_contact_details',
          type: 'rich_text',
          visible: true,
          content: {
            title: 'Visit or write',
            text: `Prestige Elevation Hub\n${address}`,
            email: input.operatorEmail || '',
            phone: input.operatorPhone || '',
          },
          settings: {},
        },
        {
          id: 'hub_contact_form',
          type: 'contact_form',
          visible: true,
          content: {
            title: 'Send a message',
            fields: [
              { name: 'name', label: 'Your name', type: 'text', required: true },
              { name: 'email', label: 'Email', type: 'email', required: true },
              { name: 'phone', label: 'Phone', type: 'tel', required: false },
              { name: 'message', label: 'How can the hub help?', type: 'textarea', required: true },
            ],
          },
          settings: {},
        },
      ],
    }),
  ];

  return mergeSiteConfig(base, {
    branding: {
      logoText: HUB.name,
      tagline: 'Coworking, client services and training in downtown Indianapolis',
    },
    homepage: {
      heroTitle: 'A working hub for business, training and client services',
      heroSubtitle: `Coworking rooms and client service appointments at ${address}.`,
      heroCtaText: 'Book the hub',
      heroCtaHref: '/book',
      heroImage: HUB_SITE_IMAGE,
      heroImageAlt: 'Prestige Elevation coworking and training space',
      features: [],
    },
    programs: [
      {
        name: 'Coworking rooms',
        description: 'Book configured rooms at the Prestige Elevation Coworking Space.',
      },
      {
        name: 'Client services',
        description: 'Book appointments with hub students and providers inside their published availability.',
      },
    ],
    contact: {
      email: input.operatorEmail ?? undefined,
      phone: input.operatorPhone ?? undefined,
      address,
      bookingUrl: MAIN_BOOKING_ROOMS_URL,
    },
    footer: {
      description: `${HUB.name} is Elevate for Humanity’s coworking and training hub in downtown Indianapolis.`,
      contactEmail: input.operatorEmail ?? undefined,
      showContactDetails: true,
    },
    seo: {
      title: 'Prestige Elevation Hub | Elevate for Humanity',
      description: 'Book coworking rooms and client service appointments at the Prestige Elevation Hub, 120 East Market Street, Suite 560, Indianapolis.',
      keywords: ['Prestige Elevation Hub', 'coworking Indianapolis', 'Elevate for Humanity'],
    },
    pages,
    meta: {
      ...base.meta,
      source: 'hub-operator-provisioning',
      designQuality: 'premium',
      requiresContentReview: false,
      hubSite: true,
      // The hub IS Prestige Elevation: its own partner-library photography
      // is declared here so publish QA can tell owned partner imagery from
      // another business's photos.
      partnerSlug: 'prestige-elevation',
    },
  });
}

export interface ProvisionHubSiteResult {
  websiteId: string;
  subdomain: string;
  publicUrl: string;
  published: boolean;
}

/**
 * Provision and publish the hub's own tenant site through the platform's
 * own machinery: organization + organization ownership for the operator,
 * the tenant provisioning path for the draft, pre-publish validation, and
 * the service-only publication RPC for the live snapshot. Idempotent: a
 * second run refreshes the same site's draft and snapshot.
 */
export async function provisionHubSite(
  db: HubOperatorDatabase,
  operatorUserId: string,
): Promise<ProvisionHubSiteResult> {
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('id, full_name, email, phone')
    .eq('id', operatorUserId)
    .maybeSingle();
  if (profileError || !profile) throw new Error('The operator profile could not be found.');

  let { data: organization } = await db
    .from('organizations')
    .select('id')
    .eq('slug', HUB_SITE_ORGANIZATION_SLUG)
    .maybeSingle();
  if (!organization) {
    const { data: inserted, error } = await db
      .from('organizations')
      .insert({
        slug: HUB_SITE_ORGANIZATION_SLUG,
        name: HUB.name,
        type: 'training_provider',
        status: 'active',
        contact_email: profile.email,
        contact_name: profile.full_name,
        phone: profile.phone,
        address: HUB.addressLines[0],
        city: 'Indianapolis',
        state: 'IN',
        zip: '46204',
        is_active: true,
        is_trial: false,
        trial_ends_at: null,
      })
      .select('id')
      .single();
    if (error || !inserted) throw new Error('The hub organization could not be created.');
    organization = inserted;
  }

  const { data: membership } = await db
    .from('organization_users')
    .select('id, role, status')
    .eq('organization_id', organization.id)
    .eq('user_id', operatorUserId)
    .maybeSingle();
  if (!membership) {
    const { error } = await db.from('organization_users').insert({
      organization_id: organization.id,
      user_id: operatorUserId,
      role: 'org_owner',
      status: 'active',
    });
    if (error) throw new Error('The operator’s hub-site ownership could not be recorded.');
  } else if (membership.role !== 'org_owner' || membership.status !== 'active') {
    const { error } = await db
      .from('organization_users')
      .update({ role: 'org_owner', status: 'active', updated_at: new Date().toISOString() })
      .eq('id', membership.id);
    if (error) throw new Error('The operator’s hub-site ownership could not be refreshed.');
  }

  const config = buildHubSiteConfig({ operatorEmail: profile.email, operatorPhone: profile.phone });
  const provisioned = await provisionTrialWebsite({
    organizationId: organization.id,
    organizationName: HUB.name,
    subdomain: HUB_SITE_SUBDOMAIN,
    trialEndsAt: null,
    contactEmail: profile.email ?? undefined,
    industry: 'Coworking',
    siteConfig: config,
    ownerUserId: operatorUserId,
  });
  if (!provisioned.ok) {
    throw new Error(
      'error' in provisioned && typeof provisioned.error === 'string'
        ? provisioned.error
        : 'The hub website could not be provisioned.',
    );
  }

  const { data: site, error: siteError } = await db
    .from('user_websites')
    .select('id, updated_at, is_published')
    .eq('id', provisioned.websiteId)
    .maybeSingle();
  if (siteError || !site) throw new Error('The hub website draft could not be read back.');

  const validation = validateSiteConfig(config, { forPublication: true });
  if (!validation.valid) {
    throw new Error(`The hub website failed pre-publish validation: ${validation.errors.map((issue) => issue.message).join(' ')}`);
  }
  // The operator's own site is held to the same hardened publish QA as any
  // builder site (asset ownership, imagery, design rules).
  const quality = validatePublishQuality(config, { websiteId: provisioned.websiteId });
  if (quality.length) {
    throw new Error(`The hub website failed publish QA: ${quality.map((issue) => issue.message).join(' ')}`);
  }
  config.claims = await loadVerifiedWebsiteClaims(db, provisioned.websiteId);

  const { data: result, error: saveError } = await db.rpc('save_website_builder_site', {
    p_website_id: provisioned.websiteId,
    p_actor_id: operatorUserId,
    p_expected_updated_at: site.updated_at,
    p_site_name: HUB.name,
    p_subdomain: HUB_SITE_SUBDOMAIN,
    p_site_config: config,
    p_publish: true,
    p_reason: 'publish',
  });
  if (saveError || !result?.website) throw new Error('The hub website could not be published.');

  const snapshot = await loadPublishedWebsiteSnapshot(db, { websiteId: provisioned.websiteId });
  if (!snapshot) throw new Error('The hub website publication could not be verified.');
  return {
    websiteId: provisioned.websiteId,
    subdomain: snapshot.subdomain,
    publicUrl: tenantPublicSiteUrl(snapshot.subdomain),
    published: true,
  };
}
