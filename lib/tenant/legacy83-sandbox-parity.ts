import type { TenantSiteConfig, TenantSitePage } from './site-types';
import {
  LEGACY83_FULL_ARTICLES, LEGACY83_JOURNAL_FEED_DATE, buildLegacy83FeedArticlePage,
  buildLegacy83FullArticlePage, buildLegacy83FullArticlesSection, legacy83JournalSlug,
} from './legacy83-journal-articles';

export const LEGACY83_WEBSITE_ID = '7ebfae31-6d45-43fc-b45c-8110b703d382';

/**
 * Pilot-parity content (owner ruling, Dec 30, 2026): where the pilot site
 * (legacy83-35-223-124-98.sslip.io) and the final site disagree, the pilot
 * governs. The G.R.O.W.S. items and the FAQ / Privacy / Terms /
 * Accessibility page texts below are the pilot's own words, pulled verbatim
 * from the pilot's rendered pages — never rewritten, never supplemented.
 */
const PILOT_GROWS_ITEMS = [
  { title: 'Goals & Guiding Values', marker: 'G', description: 'Define what the business stands for' },
  { title: 'Resilient Foundations', marker: 'R', description: 'Document the systems that keep it running' },
  { title: 'Opportunities for Diversification', marker: 'O', description: 'Test new ways to grow without losing focus' },
  { title: 'Win-Win Relationships', marker: 'W', description: 'Strengthen partnerships and team relationships' },
  { title: 'Succession and Sustainability', marker: 'S', description: 'Prepare people to carry the business forward' },
];

const PILOT_FAQ_ITEMS = [
  { question: 'What is Legacy 83 Business?', answer: 'Legacy 83 Business is a business coaching and consulting firm founded by Icy Williams. We help small business owners and entrepreneurs build sustainable growth strategies through strategic planning, leadership coaching, operational excellence, and succession planning. Our mission is to empower business leaders to build wealth, inspire teams, and leave lasting legacies.' },
  { question: 'Who is Icy Williams?', answer: 'Icy Williams is the founder of Legacy 83 Business. Her work focuses on leadership, business growth and succession planning.' },
  { question: 'What does legacy mean at Legacy 83?', answer: 'At Legacy 83, a legacy includes the people you develop, the standards you establish and the value your business creates beyond your day-to-day involvement.' },
  { question: 'Where is Legacy 83 located?', answer: 'Legacy 83 is headquartered in Cincinnati, Ohio. We work with clients throughout Ohio, the Midwest, and nationally through virtual coaching. Our address is 4724 Vine Street, Cincinnati, OH 45217.' },
  { question: 'What services does Legacy 83 offer?', answer: 'We offer four core services: Strategic Planning (vision-aligned roadmaps), Leadership Coaching (executive development and team building), Operational Excellence (systems and process optimization), and Legacy Transition (succession planning and exit strategies). All services are delivered through our proprietary G.R.O.W.S. framework.' },
  { question: 'What is the G.R.O.W.S. framework?', answer: 'The coaching workbook covers five stages: Goals & Guiding Values, Resilient Foundations, Opportunities for Diversification, Win-Win Relationships, Succession and Sustainability. The Growth IQ quiz is a separate reflection on your goals, revenue, operations, workforce and succession.' },
  { question: 'What is the Legacy Growth IQ™ Quiz?', answer: "The Legacy Growth IQ™ Quiz is a free 2-minute assessment that helps you identify what's holding your business back. You'll receive personalized insights and actionable next steps based on your responses. It's a great way to start understanding where your business stands and what areas need attention." },
  { question: 'Do you work with businesses outside of Ohio?', answer: "Yes! While we're based in Cincinnati and have a strong presence in Ohio and the Midwest, we work with clients nationally through virtual coaching. Many of our clients are located across the United States and participate in coaching sessions via video conference." },
  { question: 'How do I get started with Legacy 83?', answer: "The best way to get started is to take our free Legacy Growth IQ™ Quiz or request a strategy call with Legacy 83. During the strategy call, we'll discuss your business, challenges, and goals to determine if we're a good fit to work together." },
  { question: 'What does a typical engagement look like?', answer: 'Every engagement is customized to your needs, but typically includes: an initial discovery phase where we learn about your business, a strategy development phase where we create your roadmap, an implementation phase with regular coaching sessions and accountability, and ongoing support to measure progress and adjust as needed.' },
  { question: 'How often do we meet?', answer: 'Discuss the meeting schedule with Legacy 83 when planning your engagement.' },
  { question: 'Do you work with my team or just me?', answer: 'Both! While much of our work focuses on the business owner, we also work with leadership teams when appropriate. Building a strong leadership team is a key component of the G.R.O.W.S. framework, and we often facilitate team sessions, leadership development, and strategic planning with your key people.' },
  { question: 'What results can I expect?', answer: 'Start with a specific goal, such as documenting an important process or preparing a team member to take on a leadership role. Agree on how you will track progress with Legacy 83.' },
  { question: 'How much does coaching cost?', answer: 'Our programs are customized based on your needs, goals, and the scope of work involved. We offer various engagement levels to accommodate different budgets and situations. The best way to get specific pricing is to schedule a strategy call where we can discuss your situation and recommend the right program for you.' },
  { question: 'Is there a minimum commitment?', answer: 'Ask Legacy 83 to confirm the length of the engagement and any renewal terms in your written proposal.' },
  { question: 'Do you offer payment plans?', answer: 'Ask about payment arrangements when discussing the scope and price of your engagement.' },
  { question: "What's the ROI of business coaching?", answer: 'Choose a starting measure, such as hours spent resolving routine issues or the number of processes your team can run independently. Compare that measure over time against the cost of coaching.' },
  { question: 'What is the Legacy Leaders Community?', answer: 'Contact Legacy 83 to find out which opportunities are currently open to business owners and their teams.' },
  { question: 'What events does Legacy 83 offer?', answer: 'Visit Events & Community for current workshops and registration details. Contact Legacy 83 if you have a topic in mind.' },
  { question: 'How do I join the community?', answer: 'Contact Legacy 83 to ask about current opportunities to participate and how to join.' },
];

const PILOT_PRIVACY_TEXT = `Last updated: August 2026

1. Introduction
Legacy 83 Business Inc ("Legacy 83", "we", "us", or "our") respects your privacy and is committed to protecting your personal data. This privacy policy explains how we collect, use, and safeguard your information when you use our platform and services.

2. Information We Collect
We may collect the following types of information:
Personal Information: Name, email address, phone number, company name, and job title
Account Information: Login credentials and account preferences
Usage Data: Information about how you use our platform
Technical Data: IP address, browser type, and device information

3. How We Use Your Information
We use your information to:
Provide and maintain our services
Process your requests and transactions
Send appointment confirmations, reminders, and responses to service inquiries via SMS
Send you important updates and communications
Improve our platform and services
Comply with legal obligations

4. SMS Text Messaging
By opting into our SMS services, you represent that you are at least 18 years of age. We use SMS text messaging to send appointment confirmations, reminders, responses to service inquiries, and occasional marketing messages regarding seasonal specials and discounts to those who provide secondary consent. Message frequency varies based on your interactions with our service. Message and data rates may apply.
Mandatory Non-Sharing Clause: No mobile information will be shared with third parties/affiliates for marketing/promotional purposes. Information sharing to subcontractors in support services, such as customer service, is permitted. All other use case categories exclude text messaging originator opt-in data and consent; this information will not be shared with any third parties.
We do not sell, rent, or trade customer lists or personal data to any third parties. We do not share your data with affiliates or partners for their own marketing purposes.

5. Data Security
We implement reasonable administrative, technical, and physical safeguards to protect your personal information against unauthorized access, alteration, disclosure, or destruction. All form submissions on our website are protected using SSL (Secure Sockets Layer) encryption to ensure the secure transmission of your data.

6. Children's Privacy (COPPA)
Our website is not intended for children under 13 years of age. We do not knowingly collect personal information from children under 13. If we become aware that we have inadvertently collected information from a child under 13, we will take steps to delete such information. By opting into our SMS services, you represent that you are at least 18 years of age.

7. Cookies & Tracking Technologies
We use cookies and similar tracking technologies to enhance your experience, analyze website traffic, and understand how you interact with our platform. These technologies may collect information such as your IP address, browser type, device information, pages visited, and referring/exit pages. You can control or disable cookies through your browser settings. Please note that disabling cookies may affect certain features of our website. We do not use cookies to track your mobile opt-in status or consent decisions for SMS messaging.

8. Your Rights
You have the right to:
Access your personal data
Correct inaccurate data
Request deletion of your data
Object to processing of your data
Request data portability
Opt out of SMS messaging at any time by replying STOP

9. Contact Us
If you have any questions about this Privacy Policy, please contact us at:
Legacy 83 Business Inc
EIN: 84-3055745
4724 Vine Street
Cincinnati, OH 45217
Phone: (513) 335-1978
Email: info@legacy83business.com
Website: legacy83business.com`;

const PILOT_TERMS_TEXT = `Last updated: August 2026

1. Acceptance of Terms
By accessing or using the Legacy 83 Business Inc ("Legacy 83") platform and services, you agree to be bound by these Terms of Service. If you do not agree to these terms, please do not use our services.

2. Description of Services
Legacy 83 provides business coaching, strategic planning, and leadership development services designed to help entrepreneurs and business owners build sustainable wealth, develop high-performing teams, and create lasting legacies.

3. User Accounts
To access certain features, you must create an account. You agree to:
Provide accurate and complete information
Maintain the security of your account credentials
Notify us immediately of any unauthorized access
Accept responsibility for all activities under your account

4. Acceptable Use
You agree not to:
Use the platform for any unlawful purpose
Attempt to gain unauthorized access to our systems
Interfere with or disrupt the platform's operation
Upload malicious code or content
Violate any applicable laws or regulations

5. SMS Messaging Program
Our messaging program includes service updates, appointment confirmations, reminders, responses to service inquiries, and marketing promotions (if you have provided marketing consent). The program is designed to ensure optimal customer support and respond to service-related inquiries.
Opt-Out: You can cancel the SMS service at any time. Just text "STOP" to (513) 335-1978. After you send the SMS message "STOP" to us, we will send you an SMS message to confirm that you have been unsubscribed.
Support: If you are experiencing issues with the messaging program, you can reply with the keyword HELP for more assistance.
Frequency, Rates & Liability: Message and data rates may apply. Message frequency varies based on your interactions with our service. Carriers are not liable for delayed or undelivered messages.

6. Age Restriction & Legal Representation
By using this service, you represent and warrant that you are at least 18 years of age. If you are under 18 years old, you may not use or access our services or opt into our messaging program.

7. Privacy Policy
Your use of the messaging program is also governed by our Privacy Policy.

8. Intellectual Property
All content, features, and functionality of the Legacy 83 platform are owned by Legacy 83 Business Inc and are protected by intellectual property laws. You may not copy, modify, or distribute our content without permission.

9. Limitation of Liability
Legacy 83 shall not be liable for any indirect, incidental, special, consequential, or punitive damages resulting from your use of or inability to use our services.

10. Changes to Terms
We reserve the right to modify these terms at any time. We will notify users of significant changes via email or platform notification.

11. Contact Us
If you have any questions about these Terms of Service, please contact us at:
Legacy 83 Business Inc
EIN: 84-3055745
4724 Vine Street
Cincinnati, OH 45217
Phone: (513) 335-1978
Email: info@legacy83business.com
Website: legacy83business.com`;

const PILOT_ACCESSIBILITY_TEXT = `Legacy 83 Business is committed to ensuring digital accessibility for people with disabilities. We continually improve the user experience for everyone and apply the relevant accessibility standards.

Our Commitment
We believe that the internet should be accessible to everyone, regardless of ability. Legacy 83 Business strives to conform to the Web Content Accessibility Guidelines (WCAG) 2.1 and 2.2 at Level AA, and we are working toward Level AAA compliance where feasible.
We use the UserWay accessibility widget to provide additional accessibility features and allow users to customize their browsing experience according to their needs.

Accessibility Features
Keyboard Navigation: All functionality is available using a keyboard. Use Tab to navigate, Enter to activate, and Escape to close dialogs.
Screen Reader Support: Our site is compatible with popular screen readers including JAWS, NVDA, and VoiceOver. We use proper ARIA labels and semantic HTML.
Focus Indicators: Clear visual focus indicators help you track your position when navigating with a keyboard or assistive technology.
Text Alternatives: All images and non-text content have descriptive alt text. Videos include captions when available.
Responsive Design: Our site works on all devices and screen sizes. Content reflows properly when zoomed up to 400%.

WCAG 2.1 & 2.2 Conformance
Level A (Minimum): 1.1.1 Non-text Content - Alt text for images · 1.3.1 Info and Relationships - Semantic HTML structure · 1.4.1 Use of Color - Color is not the only visual means · 2.1.1 Keyboard - All functionality keyboard accessible · 2.4.1 Bypass Blocks - Skip navigation links · 2.4.2 Page Titled - Descriptive page titles · 3.1.1 Language of Page - HTML lang attribute · 4.1.1 Parsing - Valid HTML markup
Level AA (Standard): 1.4.3 Contrast (Minimum) - 4.5:1 text contrast ratio · 1.4.4 Resize Text - Text resizable to 200% · 1.4.10 Reflow - Content reflows at 320px width · 2.4.6 Headings and Labels - Descriptive headings · 2.4.7 Focus Visible - Visible keyboard focus · 3.2.3 Consistent Navigation - Consistent navigation · 3.2.4 Consistent Identification - Consistent naming
Level AAA (Enhanced): 1.4.6 Contrast (Enhanced) - 7:1 contrast where possible · 2.3.3 Animation from Interactions - Reduced motion support · 2.4.9 Link Purpose - Clear link text · 2.5.5 Target Size - Adequate touch target sizes

Accessibility Widget
We use UserWay to provide an accessibility widget that allows you to customize your browsing experience. Look for the accessibility icon (usually in the corner of the screen) to access features like: Increase text size · Change contrast · Highlight links · Pause animations · Reading guide · Text-to-speech

Feedback & Contact
We welcome your feedback on the accessibility of our website. If you encounter any accessibility barriers or have suggestions for improvement, please contact us: Email Us · Contact Form
We try to respond to accessibility feedback within 2 business days.
This accessibility statement was last updated on December 7, 2024.`;

const PILOT_PAGES: TenantSitePage[] = [
  {
    id: 'legacy83-pilot-faq', slug: '/faq', title: 'Frequently Asked Questions', showInNavigation: false,
    seo: { title: 'FAQ | Legacy 83 Business', description: 'Find answers about Legacy 83 services, coaching, pricing and how to get started.' },
    sections: [
      { id: 'legacy83-faq-hero', type: 'hero', visible: true, settings: { variant: 'editorial' },
        content: { eyebrow: 'Got Questions? We\'ve Got Answers', title: 'Frequently Asked Questions',
          text: 'Everything you need to know about Legacy 83, our services, and how we help business owners build lasting legacies.' } },
      { id: 'legacy83-faq-list', type: 'faq', visible: true, settings: {}, content: { title: 'Frequently Asked Questions', items: PILOT_FAQ_ITEMS } },
      { id: 'legacy83-faq-cta', type: 'cta', visible: true, settings: {},
        content: { title: 'Still Have Questions?', text: 'We\'re here to help. Reach out directly and we\'ll get back to you within 24 hours.', buttonText: 'Contact Legacy 83', buttonHref: '/contact' } },
    ],
  },
  {
    id: 'legacy83-pilot-privacy', slug: '/privacy', title: 'Privacy Policy', showInNavigation: false,
    seo: { title: 'Privacy Policy | Legacy 83 Business', description: 'How Legacy 83 Business collects, uses, and safeguards your information.' },
    sections: [
      { id: 'legacy83-privacy-body', type: 'rich_text', visible: true, settings: {}, content: { title: 'Privacy Policy', text: PILOT_PRIVACY_TEXT } },
    ],
  },
  {
    id: 'legacy83-pilot-terms', slug: '/terms', title: 'Terms of Service', showInNavigation: false,
    seo: { title: 'Terms of Service | Legacy 83 Business', description: 'The terms that govern use of the Legacy 83 Business platform and services.' },
    sections: [
      { id: 'legacy83-terms-body', type: 'rich_text', visible: true, settings: {}, content: { title: 'Terms of Service', text: PILOT_TERMS_TEXT } },
    ],
  },
  {
    id: 'legacy83-pilot-accessibility', slug: '/accessibility', title: 'Accessibility Statement', showInNavigation: false,
    seo: { title: 'Accessibility Statement | Legacy 83 Business', description: 'Legacy 83 Business is committed to ensuring digital accessibility for people with disabilities.' },
    sections: [
      { id: 'legacy83-accessibility-body', type: 'rich_text', visible: true, settings: {}, content: { title: 'Accessibility Statement', text: PILOT_ACCESSIBILITY_TEXT } },
    ],
  },
  {
    id: 'legacy83-pilot-sign-in', slug: '/sign-in', title: 'Sign In', showInNavigation: false,
    seo: { title: 'Legacy 83 account | Legacy 83 Business', description: 'Sign in to your Legacy 83 account.' },
    sections: [
      { id: 'legacy83-sign-in-hero', type: 'hero', visible: true, settings: { variant: 'editorial' },
        content: { eyebrow: 'Legacy 83 Account', title: 'Sign In',
          text: 'Sign in to your Legacy 83 account to open your Academy learning and account tools.',
          buttonText: 'Sign In', buttonHref: '/login' } },
      { id: 'legacy83-sign-in-register', type: 'cta', visible: true, settings: {},
        content: { title: 'New to Legacy 83?', text: 'Create your account to get started.', buttonText: 'Register', buttonHref: '/register' } },
    ],
  },
];
/**
 * Journal repair (acceptance walk, Dec 30, 2026): the published journal
 * page showed its four perspectives with no publication date and no link
 * to a full article page. Icy Williams asked for journal dates in 2026
 * (Dec 24, 2026). This pass dates every journal-feed entry from the
 * publication record, links each entry to its own article page rendering
 * the complete entry, appends the pilot's "Read the full articles" index,
 * and adds the pilot's nine full article pages (see
 * legacy83-journal-articles.ts for provenance). Idempotent and
 * reference-stable like the rest of this pass: a config that already
 * carries every date, link, section and page comes back untouched.
 */
function enrichLegacy83JournalPages(pages: TenantSitePage[]): TenantSitePage[] {
  const journalIndex = pages.findIndex(page => page.slug === '/journal');
  if (journalIndex === -1) return pages;
  const journalPage = pages[journalIndex];
  let sections = journalPage.sections;
  const feedIndex = sections.findIndex(section => section.type === 'journal' && section.id === 'journal-feed');
  if (feedIndex !== -1) {
    const feed = sections[feedIndex];
    const items = Array.isArray(feed.content.items) ? feed.content.items as Record<string, unknown>[] : [];
    let itemsChanged = false;
    const enrichedItems = items.map(item => {
      const needsDate = typeof item.date !== 'string' || !item.date;
      const needsHref = typeof item.articleHref !== 'string' || !item.articleHref;
      if (!needsDate && !needsHref) return item;
      itemsChanged = true;
      const title = typeof item.title === 'string' ? item.title : '';
      return {
        ...item,
        ...(needsDate ? { date: LEGACY83_JOURNAL_FEED_DATE } : {}),
        ...(needsHref ? { articleHref: `/legacy-journal/${legacy83JournalSlug(title)}` } : {}),
      };
    });
    if (itemsChanged) {
      sections = sections.map((section, index) =>
        index === feedIndex ? { ...section, content: { ...section.content, items: enrichedItems } } : section);
    }
  }
  if (!sections.some(section => section.id === 'journal-full-articles')) {
    sections = [...sections, buildLegacy83FullArticlesSection()];
  }
  let nextPages = pages;
  if (sections !== journalPage.sections) {
    nextPages = pages.map((page, index) => index === journalIndex ? { ...page, sections } : page);
  }
  const existingSlugs = new Set(nextPages.map(page => page.slug));
  const additions: TenantSitePage[] = [];
  if (feedIndex !== -1) {
    const feedSection = sections[feedIndex];
    const items = Array.isArray(feedSection.content.items) ? feedSection.content.items as Record<string, unknown>[] : [];
    for (const item of items) {
      const title = typeof item.title === 'string' ? item.title : '';
      if (!title) continue;
      const slug = `/legacy-journal/${legacy83JournalSlug(title)}`;
      if (!existingSlugs.has(slug)) {
        additions.push(buildLegacy83FeedArticlePage({
          ...item,
          date: typeof item.date === 'string' && item.date ? item.date : LEGACY83_JOURNAL_FEED_DATE,
        }));
        existingSlugs.add(slug);
      }
    }
  }
  for (const article of LEGACY83_FULL_ARTICLES) {
    const slug = `/legacy-journal/${article.slug}`;
    if (!existingSlugs.has(slug)) {
      additions.push(buildLegacy83FullArticlePage(article));
      existingSlugs.add(slug);
    }
  }
  if (additions.length) nextPages = [...nextPages, ...additions];
  return nextPages;
}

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
  // Real booking destination (Item 10, Dec 30, 2026): when the site config
  // carries meta.bookingUrl — the booking-page link of the platform-owned
  // Legacy 83 consultation calendar — both booking sections book through
  // it directly and the request-a-call fallback copy is retired.
  const bookingUrl = typeof config.meta?.bookingUrl === 'string' && config.meta.bookingUrl.startsWith('https://')
    ? config.meta.bookingUrl : '';
  // Replace only the original app-launching buttons. Keep the published
  // contact details and any new scheduling or messaging destination intact.
  let linksChanged = false;
  const linkedPages = !contact ? config.pages : config.pages.map(page => {
    const sections = page.sections.map(section => {
      const { content } = section;
      if (page === contact && section.type === 'booking' && section.id === 'consultation-booking' &&
          (content.url === 'tel:+15133351978' || bookingUrl)) {
        linksChanged = true;
        return bookingUrl
          ? { ...section, content: { ...content, url: bookingUrl, buttonText: 'Book a Consultation', text: 'Choose a time on the Legacy 83 booking calendar and your consultation is confirmed on the calendar.' } }
          : { ...section, content: { ...content, url: requestUrl, buttonText: 'Request a Call', text: requestText } };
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
          buttonText: bookingUrl ? 'Book a Consultation' : 'Request a Call', buttonHref: bookingUrl || requestUrl } },
      { id: 'legacy83-schedule-fallback', type: 'booking', visible: true,
        content: { title: 'Arrange Your Consultation',
          text: bookingUrl ? 'Choose a time on the Legacy 83 booking calendar and your consultation is confirmed on the calendar.' : requestText,
          url: bookingUrl || requestUrl, buttonText: bookingUrl ? 'Book a Consultation' : 'Send Preferred Times' }, settings: {} },
    ],
  } : undefined;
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
  // Pilot parity (owner ruling, Dec 30, 2026): the pilot's G.R.O.W.S.
  // definitions govern the home framework section, and the pilot-only
  // pages exist as real pages so their URLs stop soft-falling-back home.
  const pilotPages = pages.map(page => {
    if (page.slug !== '/') return page;
    const sections = page.sections.map(section =>
      section.type === 'features' && section.id === 'framework' && section.content.items !== PILOT_GROWS_ITEMS
        ? { ...section, content: { ...section.content, items: PILOT_GROWS_ITEMS } }
        : section);
    return sections.some((section, index) => section !== page.sections[index]) ? { ...page, sections } : page;
  });
  for (const pilotPage of PILOT_PAGES) {
    if (!pilotPages.some(page => page.slug === pilotPage.slug)) pilotPages.push(pilotPage);
  }
  const finalPages = enrichLegacy83JournalPages(pilotPages);
  const homepage = replacePortrait && config.homepage.heroImage === OLD_PORTRAIT ?
    { ...config.homepage, heroImage: SANDBOX_PORTRAIT } : config.homepage;
  const navigation = schedule && !config.navigation.some(item => item.href === schedule.slug) ?
    [...config.navigation, { label: 'Schedule a Call', href: schedule.slug }] : config.navigation;
  // Idempotency is part of the contract: a config the parity pass
  // changes in no way comes back as the same object, so callers can
  // tell "already applied" from "rewritten" by reference.
  if (homepage === config.homepage && navigation === config.navigation &&
      finalPages.length === config.pages.length &&
      finalPages.every((page, index) => page === config.pages[index])) return config;
  return { ...config, pages: finalPages, homepage, navigation };
}
