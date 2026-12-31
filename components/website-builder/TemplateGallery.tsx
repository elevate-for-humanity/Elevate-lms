'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, Check, LayoutTemplate, Loader2, Monitor, Smartphone, X } from 'lucide-react';
import {
  TEMPLATE_CATALOG,
  TEMPLATE_INDUSTRIES,
  templateDesign,
  type WebsiteTemplateSummary,
} from '@/lib/website-builder/template-catalog';

/**
 * The template gallery — browse, preview, and start from one of
 * Elevate's own complete website templates. Cards and previews are
 * painted with each template's real design system (palette and
 * typography from lib/templates/designs.ts) and its real sample
 * copy. "Use this template" posts to the templates route, which
 * builds the draft through the composition/publish engine; the
 * sample wording is a starting point the PARIS interview then
 * replaces with the customer's own verified details.
 */

function MiniPreview({ template, frame }: { template: WebsiteTemplateSummary; frame: 'desktop' | 'mobile' }) {
  const design = templateDesign(template.id);
  const colors = design?.colors;
  const primary = colors?.primary || '#173e5a';
  const accent = colors?.accent || '#a8752e';
  const background = colors?.background || '#ffffff';
  const surface = colors?.surface || '#f8fafc';
  const text = colors?.text || '#17251c';
  return (
    <div
      className={`overflow-hidden rounded-lg ring-1 ring-slate-900/10 ${frame === 'mobile' ? 'mx-auto w-[210px]' : 'w-full'}`}
      style={{ background }}
      aria-hidden="true"
    >
      <div className="flex items-center justify-between px-3 py-2" style={{ background: surface }}>
        <span className="truncate text-[10px] font-black" style={{ color: text, fontFamily: design?.fonts.heading }}>{template.sampleBusinessName}</span>
        <span className="hidden gap-2 sm:flex">
          {template.pages.slice(1, 4).map((entry) => (
            <span key={entry.slug} className="text-[8px] font-semibold" style={{ color: text, opacity: 0.65 }}>{entry.title}</span>
          ))}
        </span>
      </div>
      <div className="px-3 py-3">
        <p className="text-[8px] font-bold uppercase tracking-widest" style={{ color: accent }}>{template.industryLabel}</p>
        <p className={`mt-1 font-black leading-tight ${frame === 'mobile' ? 'text-[13px]' : 'text-[15px]'}`} style={{ color: text, fontFamily: design?.fonts.heading }}>{template.heroTitle}</p>
        <p className="mt-1 line-clamp-2 text-[9px] leading-relaxed" style={{ color: text, opacity: 0.75 }}>{template.heroText}</p>
        <span className="mt-2 inline-block rounded-full px-2 py-1 text-[8px] font-bold text-white" style={{ background: primary }}>Get started</span>
      </div>
      <div className={`grid gap-2 px-3 pb-3 ${frame === 'mobile' ? 'grid-cols-1' : 'grid-cols-3'}`}>
        {[0, 1, 2].map((index) => (
          <div key={index} className="rounded-md p-2" style={{ background: surface }}>
            <div className="h-1.5 w-3/4 rounded" style={{ background: primary, opacity: 0.85 }} />
            <div className="mt-1.5 h-1.5 w-full rounded" style={{ background: text, opacity: 0.3 }} />
            <div className="mt-1 h-1.5 w-2/3 rounded" style={{ background: text, opacity: 0.2 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TemplateGallery() {
  const [industry, setIndustry] = useState('all');
  const [selected, setSelected] = useState<WebsiteTemplateSummary | null>(null);
  const [frame, setFrame] = useState<'desktop' | 'mobile'>('desktop');
  const [businessName, setBusinessName] = useState('');
  const [using, setUsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(
    () => (industry === 'all' ? TEMPLATE_CATALOG : TEMPLATE_CATALOG.filter((template) => template.industry === industry)),
    [industry],
  );

  const openPreview = (template: WebsiteTemplateSummary) => {
    setSelected(template);
    setFrame('desktop');
    setBusinessName('');
    setError(null);
  };

  const useTemplate = async () => {
    if (!selected) return;
    setUsing(true);
    setError(null);
    try {
      const response = await fetch(`/api/apps/website-builder/templates/${selected.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessName: businessName.trim() || undefined }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not start from this template. Please try again.');
      window.location.href = data.editUrl || `/apps/website-builder/edit/${data.website?.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start from this template. Please try again.');
      setUsing(false);
    }
  };

  const selectedDesign = selected ? templateDesign(selected.id) : undefined;

  return (
    <section id="template-gallery" className="mt-10 scroll-mt-8" aria-label="Website templates">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-brand-red-700"><LayoutTemplate className="h-4 w-4" /> Template library</p>
          <h2 className="mt-1 text-2xl font-black text-slate-950">Start from a complete template</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            Every template is a complete, fully written website — pages, services, prices, and pictures included — dressed in a
            professional design system. Start from one, then PARIS walks you through replacing the sample wording with your real business details.
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Template industries">
        <button
          type="button"
          role="tab"
          aria-selected={industry === 'all'}
          onClick={() => setIndustry('all')}
          className={`rounded-full px-4 py-2 text-sm font-bold ring-1 ${industry === 'all' ? 'bg-slate-950 text-white ring-slate-950' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}
        >
          All templates
        </button>
        {TEMPLATE_INDUSTRIES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={industry === entry.id}
            onClick={() => setIndustry(entry.id)}
            className={`rounded-full px-4 py-2 text-sm font-bold ring-1 ${industry === entry.id ? 'bg-slate-950 text-white ring-slate-950' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((template) => (
          <article key={template.id} className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-brand-red-300 hover:shadow-md">
            <button type="button" onClick={() => openPreview(template)} className="block text-left" aria-label={`Preview the ${template.name} template`}>
              <div className="bg-slate-100 p-3 pb-0">
                <MiniPreview template={template} frame="desktop" />
              </div>
            </button>
            <div className="flex flex-1 flex-col p-5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-lg font-black text-slate-950">{template.name} <span className="font-bold text-slate-500">{template.styleTag}</span></h3>
                <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">{template.formatLabel}</span>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-600"><span className="font-bold text-slate-800">Good for:</span> {template.goodFor}</p>
              <p className="mt-2 text-xs font-semibold text-slate-500">{template.pages.length} pages · {templateDesign(template.id)?.name} design</p>
              <div className="mt-4 flex gap-2 pt-1">
                <button type="button" onClick={() => openPreview(template)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50">
                  Preview
                </button>
                <button type="button" onClick={() => openPreview(template)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand-red-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-red-800">
                  Use this template <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>

      {selected ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`${selected.name} template preview`}>
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5 sm:p-6">
              <div>
                <h3 className="text-2xl font-black text-slate-950">{selected.name} <span className="font-bold text-slate-500">{selected.styleTag}</span></h3>
                <p className="mt-1 text-sm text-slate-600">{selected.industryLabel} · {selected.formatLabel} · Dressed in the {selectedDesign?.name} design system</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Close template preview">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <div className="mb-3 flex gap-2">
                  <button type="button" onClick={() => setFrame('desktop')} className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-bold ${frame === 'desktop' ? 'bg-slate-950 text-white' : 'border border-slate-300 text-slate-700'}`}><Monitor className="h-4 w-4" /> Desktop</button>
                  <button type="button" onClick={() => setFrame('mobile')} className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-bold ${frame === 'mobile' ? 'bg-slate-950 text-white' : 'border border-slate-300 text-slate-700'}`}><Smartphone className="h-4 w-4" /> Mobile</button>
                </div>
                <div className="rounded-2xl bg-slate-100 p-4">
                  <MiniPreview template={selected} frame={frame} />
                  <p className="mt-3 text-center text-xs font-semibold text-slate-500">Sample site: {selected.sampleBusinessName} — “{selected.tagline}”</p>
                </div>
                <div className="mt-4">
                  <h4 className="text-sm font-black uppercase tracking-wide text-slate-500">Pages included</h4>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {selected.pages.map((entry) => (
                      <span key={entry.slug} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">{entry.title}</span>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-black uppercase tracking-wide text-slate-500">Good for</h4>
                <p className="mt-1 text-sm leading-6 text-slate-700">{selected.goodFor}</p>
                <p className="mt-3 text-sm leading-6 text-slate-600">{selected.description}</p>
                <h4 className="mt-5 text-sm font-black uppercase tracking-wide text-slate-500">What’s included</h4>
                <ul className="mt-2 space-y-1.5">
                  {selected.includes.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-sm text-slate-700"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {item}</li>
                  ))}
                </ul>

                <label className="mt-6 block text-sm font-bold text-slate-800">
                  Your business name <span className="font-semibold text-slate-500">(optional — the sample name is replaced everywhere)</span>
                  <input
                    value={businessName}
                    onChange={(event) => setBusinessName(event.target.value)}
                    placeholder={selected.sampleBusinessName}
                    maxLength={120}
                    className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal"
                  />
                </label>
                <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                  The template’s sample wording, prices, and pictures are a starting point. Your draft opens in the editor,
                  where the PARIS interview and claims steps replace them with your real business details before you publish.
                </p>
                {error ? <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{error}</div> : null}
                <button
                  type="button"
                  onClick={() => void useTemplate()}
                  disabled={using}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-red-700 px-5 py-3 font-bold text-white hover:bg-brand-red-800 disabled:opacity-60"
                >
                  {using ? <Loader2 className="h-5 w-5 animate-spin" /> : <LayoutTemplate className="h-5 w-5" />}
                  {using ? 'Building your draft…' : 'Use this template'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
