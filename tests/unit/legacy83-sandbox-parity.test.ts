import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applyLegacy83SandboxParity, LEGACY83_WEBSITE_ID } from '../../lib/tenant/legacy83-sandbox-parity';
import type { TenantSiteConfig } from '../../lib/tenant/site-types';

const old = '/images/legacy83/icy-williams-full-portrait.webp';
const portrait = '/images/legacy83/icy-williams-full-portrait-dec.webp';
const fixture = () => ({
  template: { id: 'legacy83-premium', name: 'Legacy 83 Premium' },
  branding: { primaryColor: '#123327', secondaryColor: '#d7b46a', accentColor: '#d7b46a', logoText: 'Legacy 83' },
  homepage: { heroTitle: 'Build Today', heroSubtitle: 'Legacy', heroCtaText: 'Contact', heroImage: old, features: [] },
  programs: [], navigation: [{ href: '/', label: 'Home' }, { href: '/contact', label: 'Contact' }],
  footer: { description: 'Legacy 83' }, meta: { unchanged: 'yes' },
  pages: [
    { id: 'home', slug: '/', title: 'Home', sections: [{ id: 'hero', type: 'hero', content: { image: old, title: 'Build Today', narration: 'existing narration', buttonHref: '/contact' }, settings: { variant: 'portrait' } }] },
    { id: 'contact', slug: '/contact', title: 'Contact', sections: [{ id: 'form', type: 'contact_form', content: { title: 'Contact' } }, { id: 'booking', type: 'booking', content: { url: 'tel:+15133351978' } }] },
    { id: 'academy', slug: '/academy', title: 'Academy', sections: [] },
  ],
} as TenantSiteConfig);
const apply = (config: TenantSiteConfig) => applyLegacy83SandboxParity(LEGACY83_WEBSITE_ID,'legacy83',config);
test('matches approved portrait and style without changing existing learner, contact, or metadata', () => {
  const original=fixture(), result=apply(original);
  assert.equal(result.pages![0].sections[0].content.image,portrait);
  assert.equal(result.homepage.heroImage,portrait);
  assert.equal(result.pages![0].sections[0].settings!.variant,'sandbox-parity');
  assert.equal(result.pages![0].sections[0].content.narration,'existing narration');
  assert.deepEqual(result.pages![1],original.pages![1]);
  assert.deepEqual(result.pages![2],original.pages![2]);
  assert.deepEqual(result.meta,original.meta);
  assert.equal(original.pages![0].sections[0].content.image,old);
  assert.equal(original.pages!.length,3);
});
test('home and contact buttons work in a browser without a default email or phone app', () => {
  const original = fixture();
  const [home, contact] = original.pages!;
  contact.sections[0].id = 'contact-form';
  contact.sections[1].id = 'consultation-booking';
  const call = { secondaryButtonHref: 'tel:+15133351978' };
  home.sections.push({ id: 'source-conversation', type: 'cta', content: call });
  contact.sections.push({ id: 'source-conversation', type: 'cta',
    content: { ...call, buttonHref: 'mailto:info@legacy83business.com' } });
  const result = apply(original);
  const [landing, message] = result.pages!;
  const schedule = result.pages!.find(page => page.slug === '/schedule-a-call')!;
  assert.equal(result.navigation.filter(item => item.href === schedule.slug).length, 1);
  assert.equal(landing.sections[1].content.secondaryButtonHref, schedule.slug);
  assert.equal(message.sections[2].content.secondaryButtonHref, schedule.slug);
  assert.equal(message.sections[2].content.buttonHref, '/contact#contact-form');
  assert.equal(message.sections[1].content.url, '/contact#contact-form');
  assert.equal(schedule.sections[0].content.buttonHref, '/contact#contact-form');
  assert.equal(schedule.sections[1].content.url, '/contact#contact-form');
  assert.match(String(schedule.sections[1].content.text), /confirm/);
  assert.equal(contact.sections[1].content.url, 'tel:+15133351978');
  assert.equal(apply(result), result);
});

test('hidden forms fall back to contact and owner-selected booking links survive', () => {
  const original = fixture();
  const contact = original.pages![1];
  contact.sections[0].id = 'contact-form';
  contact.sections[0].visible = false;
  contact.sections[1].id = 'consultation-booking';
  contact.sections[1].content.url = 'https://booking.example.com/';
  const result = apply(original);
  assert.equal(result.pages![1].sections[1].content.url, 'https://booking.example.com/');
  assert.equal(result.pages!.find(page => page.slug === '/schedule-a-call')!.sections[1].content.url, '/contact');
});
test('runs only for the exact website and template and is idempotent', () => {
  const original=fixture(), out=apply(original);
  assert.equal(applyLegacy83SandboxParity('wrong','legacy83',original),original);
  assert.equal(applyLegacy83SandboxParity(LEGACY83_WEBSITE_ID,'other',original),original);
  assert.equal(apply({...original,template:{id:'other',name:'Other'}}).pages!.length,3);
  assert.deepEqual(apply(out),out);
});
test('an owner-selected portrait and existing scheduling page are preserved', () => {
  const original=fixture();
  original.pages![0].sections[0].content.image='/images/owner-selected.webp';
  original.pages!.push({id:'owner',slug:'/schedule-a-call',title:'Owner schedule',sections:[]});
  const result=apply(original);
  // The protections are specific: the owner's portrait is not
  // replaced, the owner's scheduling page is not duplicated or
  // replaced, and the homepage image is untouched. (Pilot-parity
  // pages may still be appended, so identity is not the contract
  // here; non-interference is.)
  assert.equal(result.pages![0].sections[0].content.image,'/images/owner-selected.webp');
  assert.equal(result.homepage.heroImage,old);
  const schedules=result.pages!.filter(page=>page.slug==='/schedule-a-call');
  assert.equal(schedules.length,1);
  assert.equal(schedules[0],original.pages!.at(-1));
});
test('no scheduling page if no published contact page', () => {
  const original=fixture();original.pages=original.pages!.filter(x=>x.slug!=='/contact');
  assert.equal(apply(original).pages!.some(x=>x.slug==='/schedule-a-call'),false);
});
test('journal entries gain 2026 dates, article links, the full-articles index and article pages', () => {
  const original=fixture();
  original.pages!.push({ id:'journal', slug:'/journal', title:'Journal', sections:[
    { id:'journal-feed', type:'journal', content:{ title:'From the Legacy Journal', items:[
      { title:'Turn Vision Into Priorities Your Team Can Execute', category:'Strategy & Goals', excerpt:'A strong vision becomes useful when it is translated into a small set of measurable priorities, clear ownership, and a consistent review rhythm.', image:'/images/legacy83/review-growth-iq.webp', imageAlt:'Illustration of strategic thinking with chess pieces', href:'/contact' },
      { title:'Build Leadership Capacity Beyond the Owner', category:'Leadership & Workforce', excerpt:'A business becomes more resilient when decisions, accountability, and leadership do not depend on one person.', image:'/images/legacy83/review-events.webp', imageAlt:'Illustrative business leadership conversation', href:'/contact' },
      { title:'Document the Systems That Make Growth Repeatable', category:'Operations & Growth', excerpt:'Growth becomes harder to sustain when core processes live only in people’s heads.', image:'/images/legacy83/service-photography.webp', imageAlt:'Notebook representing business systems and operations', imageSegment:3, href:'/contact' },
      { title:'Succession Planning Starts Before You Are Ready to Leave', category:'Succession & Legacy', excerpt:'Succession is not only an exit event.', image:'/images/legacy83/review-continuity.webp', imageAlt:'Seedling representing continuity and long-term growth', href:'/contact' },
    ] } },
  ] });
  const result=apply(original);
  const journal=result.pages!.find(page=>page.slug==='/journal')!;
  const feed=journal.sections.find(section=>section.id==='journal-feed')!;
  const feedItems=feed.content.items as Record<string,unknown>[];
  assert.equal(feedItems.length,4);
  for (const item of feedItems) {
    assert.equal(item.date,'2026-12-01');
    assert.match(String(item.articleHref),/^\/legacy-journal\/[a-z0-9-]+$/);
    const page=result.pages!.find(p=>p.slug===item.articleHref)!;
    assert.ok(page,'article page exists for '+String(item.articleHref));
    assert.match(JSON.stringify(page.sections),/Back to The Legacy Journal/);
    assert.ok(JSON.stringify(page.sections).includes(String(item.excerpt).slice(0,40)),'article page renders the complete entry');
  }
  const full=journal.sections.find(section=>section.id==='journal-full-articles')!;
  assert.ok(full,'full-articles index section appended');
  const fullItems=full.content.items as Record<string,unknown>[];
  assert.equal(fullItems.length,9);
  const bySlug=Object.fromEntries(fullItems.map(item=>[String(item.articleHref),item]));
  assert.equal(bySlug['/legacy-journal/90-day-business-transformation-blueprint'].date,'2026-11-20');
  assert.equal(bySlug['/legacy-journal/why-most-business-coaches-fail'].date,'2026-11-15');
  assert.equal(bySlug['/legacy-journal/5-signs-business-would-collapse-without-you'].date,'2026-12-01');
  const signs=result.pages!.find(p=>p.slug==='/legacy-journal/5-signs-business-would-collapse-without-you')!;
  assert.match(JSON.stringify(signs.sections),/house of cards/);
  assert.match(JSON.stringify(signs.sections),/Take the Assessment/);
  const blueprint=result.pages!.find(p=>p.slug==='/legacy-journal/90-day-business-transformation-blueprint')!;
  assert.match(JSON.stringify(blueprint.sections),/Schedule Your Free Strategy Call/);
  assert.match(JSON.stringify(blueprint.sections),/November 20, 2026/);
  assert.equal(result.pages!.filter(p=>p.slug.startsWith('/legacy-journal/')).length,13);
  // The stored config object is never mutated, and the pass is idempotent.
  const storedFeed=(original.pages!.find(page=>page.slug==='/journal')!.sections[0].content.items as Record<string,unknown>[]);
  assert.equal(storedFeed[0].date,undefined);
  assert.deepEqual(apply(result),result);
});
