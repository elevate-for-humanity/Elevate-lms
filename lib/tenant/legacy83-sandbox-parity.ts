import type { TenantSiteConfig, TenantSitePage } from './site-types';

export const LEGACY83_WEBSITE_ID = '7ebfae31-6d45-43fc-b45c-8110b703d382';
const OLD_PORTRAIT = '/images/legacy83/icy-williams-full-portrait.webp';
const SANDBOX_PORTRAIT = '/images/legacy83/icy-williams-full-portrait-dec.webp';
const SANDBOX_FLAG = '/images/legacy83/veterans-flag.svg';

/**
 * Compatibility repair for the existing Legacy 83 publication and its editor
 * preview, not a migration to the review server. A future owner-selected image
 * or scheduling page wins; neither tenant records nor the stored draft change.
 */
export function applyLegacy83SandboxParity(
  websiteId: string, subdomain: string, config: TenantSiteConfig,
): TenantSiteConfig {
  if (websiteId !== LEGACY83_WEBSITE_ID || subdomain !== 'legacy83' ||
      config.template.id !== 'legacy83-premium' || !config.pages) return config;
  const home = config.pages.find(page => page.slug === '/');
  if (!home) return config;
  const oldHero = home.sections.find(section => section.type === 'hero' && section.id === 'hero' && section.visible !== false);
  const replacePortrait = oldHero?.content.image === OLD_PORTRAIT;
  const hasSchedule = config.pages.some(page => page.slug === '/schedule-a-call');
  const contact = config.pages.find(page => page.slug === '/contact');
  const booking = contact?.sections.find(section => section.type === 'booking' && section.visible !== false);
  // Reuse only the existing published booking destination (currently telephone).
  // Never turn a calendar not connected into an online booking.
  const bookingUrl = typeof booking?.content.url === 'string' && /^tel:\+?[\d(). -]+$/.test(booking.content.url) ? booking.content.url : null;
  const schedule: TenantSitePage | undefined = !hasSchedule && contact ? {
    id: 'legacy83-schedule-a-call', slug: '/schedule-a-call', title: 'Schedule a Call',
    navLabel: 'Schedule a Call', showInNavigation: true,
    seo: { title: 'Schedule a Consultation | Legacy 83 Business', description: 'Contact Legacy 83 to arrange a consultation.' },
    sections: [
      { id: 'legacy83-schedule-hero', type: 'hero', visible: true, settings: { variant: 'editorial' },
        content: { eyebrow: 'Consultations with Icy', title: "Let's Talk About Your Legacy",
          text: 'Arrange a conversation about your business goals and explore how Legacy 83 can help.',
          image: '/images/legacy83/review-contact.webp', imageAlt: 'An executive telephone inviting a consultation',
          buttonText: 'Contact Legacy 83', buttonHref: '/contact' } },
      { id: 'legacy83-schedule-fallback', type: 'booking', visible: true,
        content: { title: 'Arrange Your Consultation',
          text: 'Online availability is not verified. Please call or use the contact page to arrange a time.',
          url: bookingUrl || '/contact', buttonText: bookingUrl ? 'Call to Arrange a Time' : 'Contact Legacy 83' }, settings: {} },
    ],
  } : undefined;
  if (!replacePortrait && !schedule) return config;
  const pages = config.pages.map(page => replacePortrait && page.slug === '/' ? {
    ...page, sections: page.sections.map(section => section === oldHero ? {
      ...section, content: { ...section.content, image: SANDBOX_PORTRAIT, backdropImage: SANDBOX_FLAG,
        introductionTitle: 'Welcome to Legacy 83' },
      settings: { ...section.settings, variant: 'sandbox-parity', imageFrame: 'sandbox', imageFit: 'cover',
        frameBackground: '#fffde9', backdropPosition: 'full', backdropOpacity: 12, mobileOrder: 'copy-first',
        introductionPlacement: 'before-hero' },
    } : section),
  } : page);
  if (schedule) pages.push(schedule);
  return {
    ...config, pages,
    homepage: replacePortrait && config.homepage.heroImage === OLD_PORTRAIT ?
      { ...config.homepage, heroImage: SANDBOX_PORTRAIT } : config.homepage,
    navigation: schedule && !config.navigation.some(item => item.href === schedule.slug) ?
      [...config.navigation, { label: 'Schedule a Call', href: schedule.slug }] : config.navigation,
  };
}
