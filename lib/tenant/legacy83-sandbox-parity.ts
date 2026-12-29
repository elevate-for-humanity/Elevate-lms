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
  const hasForm = contact?.sections.some(section =>
    section.type === 'contact_form' && section.id === 'contact-form' && section.visible !== false);
  const requestUrl = hasForm ? '/contact#contact-form' : '/contact';
  const requestText = 'Send your preferred days, times and time zone. Icy will need to confirm an appointment with you.';
  // Replace only the original app-launching buttons. Keep the published
  // contact details and any new scheduling or messaging destination intact.
  let linksChanged = false;
  const linkedPages = !contact ? config.pages : config.pages.map(page => {
    const sections = page.sections.map(section => {
      const { content } = section;
      if (page === contact && section.type === 'booking' && section.id === 'consultation-booking' &&
          content.url === 'tel:+15133351978') {
        linksChanged = true;
        return { ...section, content: { ...content, url: requestUrl, buttonText: 'Request a Call', text: requestText } };
      }
      if (section.type !== 'cta' || section.id !== 'source-conversation') return section;
      const email = content.buttonHref === 'mailto:info@legacy83business.com';
      const phone = content.secondaryButtonHref === 'tel:+15133351978';
      if (!email && !phone) return section;
      linksChanged = true;
      return { ...section, content: {
        ...content,
        ...(email ? { buttonHref: requestUrl, buttonText: 'Send a Message' } : {}),
        ...(phone ? { secondaryButtonHref: '/schedule-a-call', secondaryButtonText: 'Schedule a Call' } : {}),
      } };
    });
    return sections.some((section, index) => section !== page.sections[index]) ? { ...page, sections } : page;
  });
  const schedule: TenantSitePage | undefined = !hasSchedule && contact ? {
    id: 'legacy83-schedule-a-call', slug: '/schedule-a-call', title: 'Schedule a Call',
    navLabel: 'Schedule a Call', showInNavigation: true,
    seo: { title: 'Schedule a Consultation | Legacy 83 Business', description: 'Contact Legacy 83 to arrange a consultation.' },
    sections: [
      { id: 'legacy83-schedule-hero', type: 'hero', visible: true, settings: { variant: 'editorial' },
        content: { eyebrow: 'Consultations with Icy', title: "Let's Talk About Your Legacy",
          text: 'Arrange a conversation about your business goals and explore how Legacy 83 can help.',
          image: '/images/legacy83/review-contact.webp', imageAlt: 'An executive telephone inviting a consultation',
          buttonText: 'Request a Call', buttonHref: requestUrl } },
      { id: 'legacy83-schedule-fallback', type: 'booking', visible: true,
        content: { title: 'Arrange Your Consultation',
          text: requestText, url: requestUrl, buttonText: 'Send Preferred Times' }, settings: {} },
    ],
  } : undefined;
  if (!replacePortrait && !schedule && !linksChanged) return config;
  const pages = linkedPages.map(page => replacePortrait && page.slug === '/' ? {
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
