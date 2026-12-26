import type { TenantSiteSection } from '@/lib/tenant/site-types';

export type TenantNarrationAttributes = {
  'data-scroll-narration'?: string;
  'data-narration'?: string;
  'data-narration-voice'?: 'warm';
  'data-narration-style'?: 'assistant';
  'data-narration-src'?: string;
};

const text = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const records = (value: unknown) => Array.isArray(value)
  ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
  : [];

/** Scope the owner-requested scroll guide to Paul's published marketing site.
 * No generated claims, private data, form values or draft previews are read.
 */
export function tenantSectionNarration(section: TenantSiteSection, enabled: boolean): TenantNarrationAttributes {
  if (!enabled || section.visible === false) return {};
  const content = section.content || {};
  const supported = ['hero', 'rich_text', 'cta', 'services', 'features', 'faq', 'contact_form'];
  if (!supported.includes(section.type)) return {};
  const parts = [text(content.title), text(content.text)];
  if (section.type === 'services' || section.type === 'features') {
    for (const item of records(content.items)) parts.push(text(item.title) || text(item.name), text(item.description) || text(item.text));
  } else if (section.type === 'cta' && section.settings?.layout === 'choices') {
    parts.push(text(content.choicesLabel), ...records(content.items).map(item => text(item.label)));
  } else if (section.type === 'faq') {
    // The answers are collapsed. Announce the visible question labels only.
    parts.push(...records(content.items).map(item => text(item.question)));
  }
  const script = text(content.narration) || parts.filter(Boolean).map(value => /[.!?]$/.test(value) ? value : value + '.').join(' ');
  if (!script) return {};
  const source = text(content.audioUrl);
  const sameOriginAudio = /^\/audio\/[a-z0-9/_-]+\.(mp3|ogg|wav)$/i.test(source) ? source : undefined;
  return {
    'data-scroll-narration': '',
    'data-narration': script.slice(0, 2400),
    'data-narration-style': 'assistant',
    'data-narration-voice': 'warm',
    ...(sameOriginAudio ? { 'data-narration-src': sameOriginAudio } : {}),
  };
}
