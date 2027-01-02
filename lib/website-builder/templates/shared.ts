import type { TenantSitePage, TenantSiteSection, TenantSiteSectionType } from '@/lib/tenant/site-types';
import type { WebsiteTemplateSummary } from '../template-catalog';

/**
 * Authoring helpers for builder templates. A template definition is a
 * complete, fully written sample site: real industry copy, real prices
 * on the sample menu, real structure — never lorem ipsum, never a
 * shell. The composition engine dresses these pages with section
 * layouts and the picture pipeline fills every imageBrief through
 * the platform's generate-on-miss path when the draft is created.
 */

export type TemplateDefinition = {
  summary: WebsiteTemplateSummary;
  pages: TenantSitePage[];
  /** One-line footer description for the sample business. */
  footerDescription: string;
  /** Contact email shown in the sample site footer/contact page. */
  contactEmail: string;
  contactPhone: string;
  location: string;
  seoKeywords: string[];
};

let sectionCounter = 0;

function section(type: TenantSiteSectionType, content: Record<string, unknown>, settings: Record<string, unknown> = {}): TenantSiteSection {
  sectionCounter += 1;
  return {
    id: `tpl-section-${sectionCounter}`,
    type,
    visible: true,
    content,
    settings,
  };
}

export function resetSectionCounter() {
  sectionCounter = 0;
}

export function page(id: string, slug: string, title: string, description: string, sections: TenantSiteSection[]): TenantSitePage {
  return {
    id,
    slug,
    title,
    showInNavigation: true,
    seo: { description },
    sections,
  };
}

export const hero = (title: string, text: string, eyebrow: string, buttonText: string, buttonHref: string, imageBrief: string, secondary?: { text: string; href: string }) =>
  section('hero', {
    eyebrow,
    title,
    text,
    buttonText,
    buttonHref,
    ...(secondary ? { secondaryButtonText: secondary.text, secondaryButtonHref: secondary.href } : {}),
    imageBrief,
    imageAlt: '',
  });

export const services = (title: string, text: string, items: Array<{ title: string; description: string; price?: string; href?: string; buttonText?: string }>) =>
  section('services', { title, text, items });

export const features = (title: string, text: string, items: Array<{ title: string; description: string }>) =>
  section('features', { title, text, items });

export const richText = (title: string, text: string, imageBrief: string, button?: { text: string; href: string }) =>
  section('rich_text', {
    title,
    text,
    imageBrief,
    imageAlt: '',
    ...(button ? { buttonText: button.text, buttonHref: button.href } : {}),
  });

export const stats = (title: string, items: Array<{ label: string; value: string }>) =>
  section('stats', { title, items });

export const testimonial = (quote: string, author: string, title = 'What customers say') =>
  section('testimonial', { title, quote, author });

export const gallery = (title: string, imageBrief: string) =>
  section('gallery', { title, items: [], imageBrief });

export const pricing = (title: string, text: string, items: Array<{ title: string; price: string; description: string }>) =>
  section('pricing', { title, text, items });

export const faq = (title: string, items: Array<{ question: string; answer: string }>) =>
  section('faq', { title, items });

export const cta = (title: string, text: string, buttonText: string, buttonHref: string) =>
  section('cta', { title, text, buttonText, buttonHref });

export const booking = (title: string, text: string, buttonText: string) =>
  section('booking', { title, text, buttonText, bookingUrl: '/contact', url: '/contact' });

export const contactForm = (title: string) =>
  section('contact_form', {
    title,
    fields: [
      { name: 'name', label: 'Your name', type: 'text', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
      { name: 'phone', label: 'Phone', type: 'tel', required: false },
      { name: 'message', label: 'How can we help?', type: 'textarea', required: true },
    ],
  });

export const products = (title: string, text: string, items: Array<{ name: string; price: string; description: string; href?: string; offerId?: string; buttonText?: string }>) =>
  section('products', { title, text, items });
