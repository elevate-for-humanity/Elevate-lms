'use client';

import { useEffect, useMemo, useState } from 'react';
import { SectionImagePicker } from './SectionImagePicker';
import { WebsiteFooterPresentationEditor } from './WebsiteFooterPresentationEditor';
import { WebsiteLinkGroupsEditor } from './WebsiteLinkGroupsEditor';
import { WebsiteDesignPanel } from './WebsiteDesignPanel';
import { useWebsiteConfig } from '@/components/website-builder/WebsiteConfigProvider';
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection, TenantSiteSectionType } from '@/lib/tenant/site-types';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import { SECTION_LAYOUTS } from '@/lib/website-builder/asset-engine/layout-library';

const SECTION_TYPES: TenantSiteSectionType[] = [
  'hero', 'rich_text', 'features', 'services', 'products', 'gallery', 'image', 'video',
  'faq', 'team', 'pricing', 'cta', 'contact_form', 'hiring_application', 'booking',
];

function sectionPreset(type: TenantSiteSectionType, index: number): TenantSiteSection {
  const base = { id: `section_${Date.now()}_${index}`, type, visible: true, settings: {} } as TenantSiteSection;
  switch (type) {
    case 'hero': return { ...base, content: { eyebrow: 'New section', title: 'Add a clear headline', text: 'Describe what visitors should know.', buttonText: 'Learn more', buttonHref: '/contact' } };
    case 'rich_text': return { ...base, content: { title: 'Section title', text: 'Add your content here.' } };
    case 'features': return { ...base, content: { title: 'Highlights', items: [{ title: 'Highlight one', description: 'Explain the value.' }, { title: 'Highlight two', description: 'Explain the value.' }, { title: 'Highlight three', description: 'Explain the value.' }] } };
    case 'services': return { ...base, content: { title: 'Services', items: [{ title: 'Service one', description: 'Describe this service.' }] } };
    case 'products': return { ...base, content: { title: 'Products', items: [] } };
    case 'gallery': return { ...base, content: { title: 'Gallery', items: [] } };
    case 'image': return { ...base, content: { image: '', alt: '', caption: '' } };
    case 'video': return { ...base, content: { title: 'Video', url: '' } };
    case 'faq': return { ...base, content: { title: 'Frequently asked questions', items: [{ question: 'Question', answer: 'Answer' }] } };
    case 'team': return { ...base, content: { title: 'Meet the team', items: [] } };
    case 'pricing': return { ...base, content: { title: 'Pricing', items: [] } };
    case 'cta': return { ...base, content: { title: 'Ready to get started?', text: 'Tell visitors what to do next.', buttonText: 'Contact us', buttonHref: '/contact' } };
    case 'contact_form': return { ...base, content: { title: 'Send a message', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'message', label: 'Message', type: 'textarea', required: true }] } };
    case 'booking': return { ...base, content: { title: 'Book an appointment', text: 'Choose a time that works for you.', bookingUrl: '' } };
    default: return { ...base, content: {} };
  }
}

function pageId() { return `page_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`; }

export function ZeroCodeStructureEditor({ websiteId, initialConfig }: { websiteId: string; initialConfig: TenantSiteConfig }) {
  const [config, setConfig] = useWebsiteConfig(initialConfig);
  const [selectedPage, setSelectedPage] = useState('/');
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newSectionType, setNewSectionType] = useState<TenantSiteSectionType>('rich_text');
  const [newSectionLayoutId, setNewSectionLayoutId] = useState('');
  const newSectionLayouts = SECTION_LAYOUTS.filter((layout) => layout.sectionTypes.includes(newSectionType));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const pages = config.pages || [];
  const page = pages.find((item) => item.slug === selectedPage) || pages[0];
  const selectedSection = page?.sections.find((section) => section.id === selectedSectionId) || null;
  const selectedSectionIndex = page && selectedSection ? page.sections.findIndex((section) => section.id === selectedSection.id) : -1;

  async function persist(next: TenantSiteConfig, notice = 'Website structure saved.') {
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(`/api/apps/website-builder/sites/${websiteId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteConfig: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save website');
      const saved = data.website?.site_config ? ensureComposableSiteConfig(data.website.site_config as TenantSiteConfig) : ensureComposableSiteConfig(next);
      setConfig(saved); setMessage(notice);
      return saved;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save website');
      return null;
    } finally { setBusy(false); }
  }

  function replacePage(nextPage: TenantSitePage) {
    return ensureComposableSiteConfig({ ...config, pages: pages.map((item) => item.id === nextPage.id ? nextPage : item) });
  }

  async function addPage() {
    const title = newPageTitle.trim();
    if (!title) return;
    let slug = normalizePageSlug(title);
    if (pages.some((item) => item.slug === slug)) slug = normalizePageSlug(`${title}-${pages.length + 1}`);
    const nextPage: TenantSitePage = { id: pageId(), slug, title, navLabel: title, showInNavigation: true, seo: { title, description: '' }, sections: [sectionPreset('hero', 0)] };
    const saved = await persist(ensureComposableSiteConfig({ ...config, pages: [...pages, nextPage] }), `Added ${title}.`);
    if (saved) { setSelectedPage(slug); setSelectedSectionId(null); setNewPageTitle(''); }
  }

  async function renamePage(title: string) {
    if (!page) return;
    const clean = title.trim(); if (!clean) return;
    const nextPage = { ...page, title: clean, navLabel: clean, seo: { ...page.seo, title: page.seo?.title || clean } };
    await persist(replacePage(nextPage), 'Page name updated.');
  }

  async function removePage() {
    if (!page || page.slug === '/') return;
    if (!window.confirm(`Delete the ${page.title} page?`)) return;
    const remaining = pages.filter((item) => item.id !== page.id);
    const prune = (groups: TenantSiteConfig['navigationGroups']) => groups?.map(group => ({ ...group, pageIds: group.pageIds.filter(id => id !== page.id) })).filter(group => group.pageIds.length);
    const saved = await persist(ensureComposableSiteConfig({ ...config, pages: remaining, navigationGroups: prune(config.navigationGroups), footer: { ...config.footer, linkGroups: prune(config.footer.linkGroups) } }), `${page.title} removed.`);
    if (saved) { setSelectedPage('/'); setSelectedSectionId(null); }
  }

  async function addSection() {
    if (!page) return;
    const preset = sectionPreset(newSectionType, page.sections.length);
    const layout = SECTION_LAYOUTS.find((entry) => entry.id === newSectionLayoutId && entry.sectionTypes.includes(newSectionType));
    if (layout) {
      preset.settings = { ...(preset.settings || {}), ...layout.settings, layoutId: layout.id };
      if (layout.image && !('image' in preset.content)) preset.content = { ...preset.content, image: '' };
    }
    const nextPage = { ...page, sections: [...page.sections, preset] };
    const saved = await persist(replacePage(nextPage), `${newSectionType.replaceAll('_', ' ')} section added.`);
    if (saved) {
      const fresh = saved.pages?.find((item) => item.id === page.id);
      setSelectedSectionId(fresh?.sections.at(-1)?.id || null);
    }
  }

  async function removeSection() {
    if (!page || !selectedSection) return;
    if (!window.confirm('Remove this section?')) return;
    const nextPage = { ...page, sections: page.sections.filter((section) => section.id !== selectedSection.id) };
    const saved = await persist(replacePage(nextPage), 'Section removed.');
    if (saved) setSelectedSectionId(null);
  }

  async function moveSection(delta: number) {
    if (!page || !selectedSection || selectedSectionIndex < 0) return;
    const target = selectedSectionIndex + delta;
    if (target < 0 || target >= page.sections.length) return;
    const sections = [...page.sections];
    const [moved] = sections.splice(selectedSectionIndex, 1);
    sections.splice(target, 0, moved);
    await persist(replacePage({ ...page, sections }), 'Section order updated.');
  }

  async function updateSectionField(key: string, value: string | Record<string, unknown>[]) {
    if (!page || !selectedSection) return;
    const nextSection = { ...selectedSection, content: { ...selectedSection.content, [key]: value } };
    const nextPage = { ...page, sections: page.sections.map((section) => section.id === selectedSection.id ? nextSection : section) };
    const next = replacePage(nextPage);
    if (page.slug === '/' && selectedSection.type === 'hero' && key === 'image' && typeof value === 'string') next.meta = { ...next.meta, heroImageOverride: value };
    if (page.slug === '/shop' && selectedSection.type === 'products' && key === 'items' && Array.isArray(value)) {
      const old = new Set(Array.isArray(selectedSection.content.items) ? selectedSection.content.items.map(item => item && typeof item === 'object' ? (item as Record<string, unknown>).href : null) : []);
      next.products = [...(config.products || []).filter(p => !old.has(p.href)), ...value.flatMap(item => typeof item.name === 'string' && typeof item.href === 'string' ? [{ name: item.name, href: item.href, price: typeof item.price === 'string' ? item.price : undefined, image: typeof item.image === 'string' ? item.image : undefined, description: typeof item.description === 'string' ? item.description : undefined }] : [])];
    }
    await persist(next, 'Section content updated.');
  }

  async function updateSectionLayout(layout: string) {
    if (!page || !selectedSection) return;
    const nextSection = { ...selectedSection, settings: { ...selectedSection.settings, layout } };
    await persist(replacePage({ ...page, sections: page.sections.map(section => section.id === selectedSection.id ? nextSection : section) }), 'Section layout updated.');
  }

  async function updateBackdropSetting(key: 'backdropPosition' | 'backdropOpacity', value: string) {
    if (!page || !selectedSection) return;
    if (key === 'backdropOpacity' && (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100)) {
      setError('Backdrop opacity must be a number between 0 and 100.'); setMessage(''); return;
    }
    const nextSection = { ...selectedSection, settings: { ...selectedSection.settings, [key]: key === 'backdropOpacity' ? Number(value) : value } };
    await persist(replacePage({ ...page, sections: page.sections.map(section => section.id === selectedSection.id ? nextSection : section) }), 'Hero backdrop updated.');
  }

  async function updateIntroductionPlacement(value: string) {
    if (!page || !selectedSection) return;
    const introductionPlacement = value === 'before-hero' ? 'before-hero' : 'in-hero';
    const nextSection = { ...selectedSection, settings: { ...selectedSection.settings, introductionPlacement } };
    await persist(replacePage({ ...page, sections: page.sections.map(section => section.id === selectedSection.id ? nextSection : section) }), 'Introduction placement updated.');
  }

  const fieldValues = useMemo(() => {
    const c = selectedSection?.content || {};
    return {
      title: typeof c.title === 'string' ? c.title : '',
      text: typeof c.text === 'string' ? c.text : '',
      image: typeof c.image === 'string' ? c.image : '',
      imageAlt: typeof c.imageAlt === 'string' ? c.imageAlt : typeof c.alt === 'string' ? c.alt : '',
      buttonText: typeof c.buttonText === 'string' ? c.buttonText : '',
      buttonHref: typeof c.buttonHref === 'string' ? c.buttonHref : '',
    };
  }, [selectedSection]);

  return (
    <section className="border-b border-slate-200 bg-white">
      <WebsiteDesignPanel websiteId={websiteId} initialConfig={config} />
      <div className="mx-auto max-w-7xl px-4 py-5">
        <details className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-5">
          <summary className="cursor-pointer text-lg font-black text-slate-950">Detailed page & section controls</summary>
          <p className="mt-2 text-sm leading-6 text-slate-600">Open these controls when you need to add, rename, reorder, or precisely edit pages and sections. Routine changes still require no code.</p>
          {(message || error) ? <div className={`mt-4 rounded-xl border p-3 text-sm font-semibold ${error ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{error || message}</div> : null}

          <label className="mt-4 flex min-h-11 items-center gap-3 text-sm font-bold"><input type="checkbox" disabled={busy} checked={config.footer.showContactDetails === true} onChange={event => void persist({ ...config, footer: { ...config.footer, showContactDetails: event.target.checked } }, 'Footer contact details saved.')} />Show saved business contact details in footer</label><p className="mt-1 text-xs text-slate-500">Uses the email, phone, address and hours already saved in your business contact settings.</p><WebsiteFooterPresentationEditor config={config} busy={busy} onSave={next => persist(next, 'Footer presentation saved.')} /><WebsiteLinkGroupsEditor config={config} busy={busy} onSave={next => void persist(next, 'Navigation groups saved.')} />
          <div className="mt-5 grid gap-5 lg:grid-cols-[280px_1fr]">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="font-black">Pages</h2>
              <div className="mt-3 space-y-2">{pages.map((item) => <button key={item.id} type="button" onClick={() => { setSelectedPage(item.slug); setSelectedSectionId(null); }} className={`w-full rounded-xl px-3 py-2 text-left text-sm font-bold ${item.slug === page?.slug ? 'bg-slate-950 text-white' : 'bg-slate-50 text-slate-700'}`}>{item.title}<span className="ml-2 text-xs opacity-60">{item.slug}</span></button>)}</div>
              <div className="mt-4 flex gap-2"><input value={newPageTitle} onChange={(e) => setNewPageTitle(e.target.value)} placeholder="New page name" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button type="button" disabled={busy || !newPageTitle.trim()} onClick={() => void addPage()} className="rounded-lg bg-slate-950 p-2 text-white disabled:opacity-40" aria-label="Add page"><Plus className="h-4 w-4" /></button></div>
              {page ? <div className="mt-4 space-y-2 border-t border-slate-200 pt-4"><label className="block text-xs font-black uppercase tracking-wide text-slate-500">Page name</label><input key={page.id} defaultValue={page.title} onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== page.title) void renamePage(e.target.value); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />{page.slug !== '/' ? <button type="button" disabled={busy} onClick={() => void removePage()} className="inline-flex items-center gap-2 text-xs font-black text-red-700"><Trash2 className="h-4 w-4" /> Delete page</button> : null}</div> : null}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-black">Sections · {page?.title}</h2><p className="mt-1 text-xs text-slate-500">Select a section to move, remove, or edit its common content fields.</p></div><div className="flex flex-wrap gap-2"><select value={newSectionType} onChange={(e) => { setNewSectionType(e.target.value as TenantSiteSectionType); setNewSectionLayoutId(''); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" aria-label="Section type">{SECTION_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}</select><select value={newSectionLayoutId} onChange={(e) => setNewSectionLayoutId(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" aria-label="Section layout"><option value="">Standard layout</option>{newSectionLayouts.map((layout) => <option key={layout.id} value={layout.id}>{layout.name}</option>)}</select><button type="button" disabled={busy || !page} onClick={() => void addSection()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-black text-white disabled:opacity-40"><Plus className="h-4 w-4" /> Add section</button></div></div>

              <div className="mt-4 grid gap-4 xl:grid-cols-[260px_1fr]">
                <div className="space-y-2">{page?.sections.map((section, index) => <button key={section.id} type="button" onClick={() => setSelectedSectionId(section.id)} className={`w-full rounded-xl border px-3 py-3 text-left text-sm ${selectedSection?.id === section.id ? 'border-indigo-300 bg-indigo-50 font-black text-indigo-950' : 'border-slate-200 bg-slate-50 font-bold text-slate-700'}`}><span>{index + 1}. {section.type.replaceAll('_', ' ')}</span>{typeof section.settings?.layoutId === 'string' && SECTION_LAYOUTS.some((layout) => layout.id === section.settings?.layoutId) ? <span className="mt-0.5 block text-xs font-semibold opacity-70">{SECTION_LAYOUTS.find((layout) => layout.id === section.settings?.layoutId)?.name}</span> : null}</button>)}</div>

                {selectedSection ? <div key={selectedSection.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-wider text-indigo-700">Selected section</p><h3 className="font-black capitalize">{selectedSection.type.replaceAll('_', ' ')}</h3></div><div className="flex gap-1"><button type="button" disabled={busy || selectedSectionIndex <= 0} onClick={() => void moveSection(-1)} className="rounded-lg border border-slate-300 bg-white p-2 disabled:opacity-30" aria-label="Move section up"><ArrowUp className="h-4 w-4" /></button><button type="button" disabled={busy || selectedSectionIndex >= (page?.sections.length || 0) - 1} onClick={() => void moveSection(1)} className="rounded-lg border border-slate-300 bg-white p-2 disabled:opacity-30" aria-label="Move section down"><ArrowDown className="h-4 w-4" /></button><button type="button" disabled={busy} onClick={() => void removeSection()} className="rounded-lg border border-red-200 bg-white p-2 text-red-700" aria-label="Delete section"><Trash2 className="h-4 w-4" /></button></div></div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2"><QuickField label="Title" value={fieldValues.title} onSave={(value) => updateSectionField('title', value)} /><QuickField label="Text" value={fieldValues.text} onSave={(value) => updateSectionField('text', value)} multiline /><QuickField label="Image URL" value={fieldValues.image} onSave={(value) => updateSectionField('image', value)} /><QuickField label="Image alt text" value={fieldValues.imageAlt} onSave={(value) => updateSectionField(selectedSection.type === 'image' ? 'alt' : 'imageAlt', value)} /><QuickField label="Button text" value={fieldValues.buttonText} onSave={(value) => updateSectionField('buttonText', value)} /><QuickField label="Button destination" value={fieldValues.buttonHref} onSave={(value) => updateSectionField('buttonHref', value)} /></div>
                  {selectedSection.type === 'hero' ? <div className="mt-4 grid gap-3 sm:grid-cols-2"><QuickField label="Decorative hero image URL" value={typeof selectedSection.content.backdropImage === 'string' ? selectedSection.content.backdropImage : ''} onSave={value => updateSectionField('backdropImage', value)} /><label className="block"><span className="mb-1 block text-xs font-black text-slate-600">Backdrop placement</span><select disabled={busy} value={String(selectedSection.settings?.backdropPosition || 'full')} onChange={event => void updateBackdropSetting('backdropPosition', event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="full">Full width</option><option value="left">Left side</option><option value="right">Right side</option></select></label><QuickField label="Backdrop opacity (%)" value={String(selectedSection.settings?.backdropOpacity === undefined ? 12 : selectedSection.settings.backdropOpacity)} onSave={value => updateBackdropSetting('backdropOpacity', value)} /><label className="block"><span className="mb-1 block text-xs font-black text-slate-600">Introduction placement</span><select value={selectedSection.settings?.introductionPlacement === 'before-hero' ? 'before-hero' : 'in-hero'} disabled={busy} onChange={event => void updateIntroductionPlacement(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="in-hero">Inside hero</option><option value="before-hero">Separate band above hero</option></select></label><QuickField label="Introduction heading" value={typeof selectedSection.content.introductionTitle === 'string' ? selectedSection.content.introductionTitle : ''} onSave={value => updateSectionField('introductionTitle', value)} /><QuickField label="Introduction transcript" value={typeof selectedSection.content.narration === 'string' ? selectedSection.content.narration : ''} onSave={value => updateSectionField('narration', value)} multiline /><QuickField label="Recorded introduction URL" value={typeof selectedSection.content.audioUrl === 'string' ? selectedSection.content.audioUrl : ''} onSave={value => updateSectionField('audioUrl', value)} /><QuickField label="Background music URL" value={typeof selectedSection.content.musicUrl === 'string' ? selectedSection.content.musicUrl : ''} onSave={value => updateSectionField('musicUrl', value)} /></div> : null}
                  {['hero','image','cta'].includes(selectedSection.type) ? <SectionImagePicker websiteId={websiteId} onSelect={url=>updateSectionField('image',url)} images={[...new Set((config.pages || []).flatMap(p=>p.sections.map(s=>typeof s.content.image==='string'?s.content.image:'')).filter(Boolean))].slice(0,12)} /> : null}
                  {selectedSection.type === 'cta' ? <label className="mt-4 block"><span className="mb-1 block text-xs font-black text-slate-600">Call to action layout</span><select aria-label="Call to action layout" disabled={busy} value={typeof selectedSection.settings?.layout === 'string' ? selectedSection.settings.layout : ''} onChange={event => void updateSectionLayout(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">Standard</option><option value="split">Split image and text</option><option value="choices">Guided choices</option></select></label> : null}
                  {selectedSection.type === 'cta' && selectedSection.settings?.layout === 'choices' ? <SectionItemsEditor kind="choices" key={JSON.stringify(selectedSection.content.items)} items={Array.isArray(selectedSection.content.items) ? selectedSection.content.items.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : []} busy={busy} onSave={(items) => updateSectionField('items', items)} /> : null}
                  {selectedSection.type === 'products' ? <SectionItemsEditor kind="products" key={JSON.stringify(selectedSection.content.items)} items={Array.isArray(selectedSection.content.items) ? selectedSection.content.items.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : []} busy={busy} onSave={(items) => updateSectionField('items', items)} /> : null}
                </div> : <div className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">Select a section to edit it without code.</div>}
              </div>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-500"><Save className="h-4 w-4" /> Changes save through the same validated Website Builder API and revision system used by PARIS.</div>
        </details>
      </div>
    </section>
  );
}

function QuickField({ label, value, onSave, multiline = false }: { label: string; value: string; onSave: (value: string) => Promise<unknown>; multiline?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const common = { value: draft, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value), onBlur: () => { if (draft !== value) void onSave(draft); }, className: 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm' };
  return <label className="block"><span className="mb-1 block text-xs font-black text-slate-600">{label}</span>{multiline ? <textarea {...common} rows={4} /> : <input {...common} />}</label>;
}

function SectionItemsEditor({ kind, items, busy, onSave }: {
  kind: 'products' | 'choices';
  items: Record<string, unknown>[];
  busy: boolean;
  onSave: (items: Record<string, unknown>[]) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(() => items.map(item => ({ ...item })));
  const choices = kind === 'choices';
  const singular = choices ? 'choice' : 'product';
  const nameField = choices ? 'label' : 'name';
  const fields = choices ? [
    ['label', 'Choice label'], ['description', 'Explanation'], ['href', 'Destination'], ['buttonText', 'Link text'],
  ] as const : [
    ['name', 'Product name'], ['description', 'Description'], ['price', 'Displayed price'],
    ['image', 'Product image URL'], ['imageAlt', 'Image description'],
    ['href', 'Product page or checkout URL'], ['buttonText', 'Button text'],
  ] as const;
  function change(index: number, field: string, value: string) {
    setDraft(current => current.map((item, i) => i === index ? { ...item, [field]: value } : item));
  }
  return <fieldset disabled={busy} className="mt-5 space-y-4">
    <legend className="font-black">{choices ? 'Guided choices' : 'Products'}</legend>
    <p className="text-sm text-slate-600">{choices ? 'Each choice shows its own explanation and link. Selecting a choice does not submit a form.' : 'Edit the products displayed in this section. Purchase links must point to your configured checkout.'}</p>
    {draft.map((item, index) => <div key={index} className="rounded-xl border border-slate-200 bg-white p-4">
      <h4 className="mb-3 font-bold">{choices ? 'Choice' : 'Product'} {index + 1}</h4>
      <div className="grid gap-3 sm:grid-cols-2">{fields.map(([field, label]) => <label key={field} className="block">
        <span className="mb-1 block text-xs font-black text-slate-600">{label}</span>
        {field === 'description'
          ? <textarea aria-label={`${label} ${index + 1}`} value={typeof item[field] === 'string' ? item[field] as string : ''} onChange={event => change(index, field, event.target.value)} rows={3} className="w-full rounded-lg border border-slate-300 p-2 text-sm" />
          : <input aria-label={`${label} ${index + 1}`} value={typeof item[field] === 'string' ? item[field] as string : ''} onChange={event => change(index, field, event.target.value)} className="w-full rounded-lg border border-slate-300 p-2 text-sm" />}
      </label>)}</div>
    </div>)}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={busy || draft.length >= (choices ? 12 : 60)} onClick={() => setDraft(current => [...current, { [nameField]: '', description: '' }])} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold">Add {singular}</button>
      <button type="button" disabled={busy || draft.some(item => typeof item[nameField] !== 'string' || !(item[nameField] as string).trim())} onClick={() => void onSave(draft)} className="rounded-lg bg-indigo-700 px-3 py-2 text-sm font-black text-white disabled:opacity-40">Save {choices ? 'choices' : 'products'}</button>
    </div>
  </fieldset>;
}

