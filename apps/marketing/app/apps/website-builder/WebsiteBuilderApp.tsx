'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Plus, ExternalLink, Pencil, Globe2, Upload, Sparkles, X, LayoutTemplate } from 'lucide-react';
import { PromptWebsiteCreator } from '@/components/website-builder/PromptWebsiteCreator';
import { ParisWebsiteChatInterview } from '@/components/website-builder/ParisWebsiteChatInterview';
import { TemplateGallery } from '@/components/website-builder/TemplateGallery';
import { ParisWebsiteInterview } from '@/components/store/ParisWebsiteInterview';
import { tenantPublicHost, tenantPublicSiteUrl } from '@/lib/tenant/public-site-url';
import { WEBSITE_BUILDER_CREDIT_COSTS, WEBSITE_BUILDER_TRIAL } from '@/lib/apps/website-builder-credit-policy';

type WebsiteRow = {
  id: string;
  site_name?: string | null;
  subdomain?: string | null;
  is_published?: boolean | null;
  publicUrl?: string | null;
  publishedSubdomain?: string | null;
  updated_at?: string | null;
};

type SubscriptionRow = {
  status?: string | null;
  plan?: string | null;
  trial_ends_at?: string | null;
};

interface Props {
  user: { id: string; email?: string | null };
  subscription: SubscriptionRow;
  websites: WebsiteRow[];
  trialDaysRemaining: number;
  trialCreditBalance: number | null;
}

const plansUrl = '/store/apps/website-builder#plans';

export function WebsiteBuilderApp({ subscription, websites: initialWebsites, trialDaysRemaining, trialCreditBalance }: Props) {
  const [websites, setWebsites] = useState(initialWebsites);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showInterview, setShowInterview] = useState(false);
  const [interviewMode, setInterviewMode] = useState<'chat' | 'form'>('chat');
  const isTrial = subscription.status === 'trial';
  const generationCost = WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation;
  const cannotGenerate = isTrial && trialCreditBalance !== null && trialCreditBalance < generationCost;
  const showUpgrade = isTrial && (cannotGenerate || trialDaysRemaining <= 3);

  const createWebsite = async () => {
    setCreating(true);
    setError(null);
    try {
      const response = await fetch('/api/apps/website-builder/sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteName: `My Website ${websites.length + 1}` }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create website');
      window.location.href = `/apps/website-builder/edit/${data.website.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create website');
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-6xl">
        <section className="grid items-center gap-6 overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm md:grid-cols-[1fr_0.9fr] sm:p-8">
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-brand-red-700">Elevate Apps</p>
            <h1 className="mt-1 text-3xl font-black text-slate-900">AI Website Builder</h1>
            <p className="mt-2 max-w-2xl text-slate-600">
              Choose to build a new website or bring an existing one. PARIS handles the design, and you can preview, request changes, and publish without writing code.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {cannotGenerate ? (
                <Link href={plansUrl} className="inline-flex items-center gap-2 rounded-xl bg-brand-red-700 px-5 py-3 font-bold text-white hover:bg-brand-red-800">
                  Compare paid plans
                </Link>
              ) : (
                <button type="button" onClick={() => setShowInterview(true)} className="inline-flex items-center gap-2 rounded-xl bg-brand-red-700 px-5 py-3 font-bold text-white hover:bg-brand-red-800">
                  <Sparkles className="h-5 w-5" /> Build with PARIS
                </button>
              )}
              <button type="button" onClick={createWebsite} disabled={creating} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60">
                <Plus className="h-5 w-5" /> {creating ? 'Creating…' : 'Blank Website'}
              </button>
              <a href="#template-gallery" className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-800 hover:bg-slate-50">
                <LayoutTemplate className="h-5 w-5" /> Browse templates
              </a>
            </div>
          </div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-slate-100 md:aspect-[16/10]">
            <Image src="/images/pages/platform-page-12.webp" alt="Preview of the Elevate Website Builder"
              fill priority sizes="(max-width: 767px) 90vw, 520px" className="object-contain" />
          </div>
        </section>

        <div className="mt-6 flex flex-wrap gap-3 text-sm">
          <span className="rounded-full bg-white px-4 py-2 font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200">Plan: {subscription.plan || 'starter'}</span>
          <span className="rounded-full bg-white px-4 py-2 font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200">Status: {subscription.status || 'unknown'}</span>
          {subscription.status === 'trial' && (
            <span className="rounded-full bg-amber-50 px-4 py-2 font-semibold text-amber-800 ring-1 ring-amber-200">{Math.max(0, trialDaysRemaining)} trial days remaining</span>
          )}
        </div>

        {isTrial && (
          <section className={`mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${showUpgrade ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
            aria-label="Website Builder trial credits">
            <div>
              <h2 className="font-black text-slate-950">{trialCreditBalance === null ? 'Trial balance temporarily unavailable' : `${trialCreditBalance} trial credits remaining`}</h2>
              <p className="mt-1 text-sm text-slate-700">
                {cannotGenerate
                  ? `A new AI draft needs ${generationCost} credits. Choose a paid plan to keep building.`
                  : `Your ${WEBSITE_BUILDER_TRIAL.days}-day trial includes ${WEBSITE_BUILDER_TRIAL.credits} credits. An AI draft uses ${generationCost}; a PARIS edit uses ${WEBSITE_BUILDER_CREDIT_COSTS.paris_edit}. Choose a plan to continue after the trial ends.`}
              </p>
            </div>
            {!cannotGenerate && <Link href={plansUrl} className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800">Upgrade my plan</Link>}
          </section>
        )}

        {error && <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800">{error}</div>}

        {showInterview ? (
          <section id="paris-website-interview" className="mt-8 rounded-3xl border border-brand-red-200 bg-brand-red-50/40 p-3 sm:p-5">
            {websites.length > 0 ? (
              <div className="mb-3 flex justify-end">
                <button type="button" onClick={() => setShowInterview(false)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-bold text-slate-600 hover:bg-white hover:text-slate-900" aria-label="Close PARIS interview">
                  <X className="h-4 w-4" /> Close
                </button>
              </div>
            ) : null}
            <PromptWebsiteCreator />
            <div className="mt-6 flex flex-wrap items-center gap-2" role="tablist" aria-label="How PARIS gathers your brief">
              <span className="text-sm font-bold text-slate-700">Guided interview:</span>
              <button type="button" role="tab" aria-selected={interviewMode === 'chat'} onClick={() => setInterviewMode('chat')} className={`rounded-full px-4 py-2 text-sm font-bold transition ${interviewMode === 'chat' ? 'bg-slate-950 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
                Chat with PARIS
              </button>
              <button type="button" role="tab" aria-selected={interviewMode === 'form'} onClick={() => setInterviewMode('form')} className={`rounded-full px-4 py-2 text-sm font-bold transition ${interviewMode === 'form' ? 'bg-slate-950 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
                Guided form
              </button>
            </div>
            {interviewMode === 'chat' ? (
              <div className="mt-4">
                <ParisWebsiteChatInterview onCreated={(website) => { setWebsites((current) => [website, ...current]); setShowInterview(false); }} />
              </div>
            ) : (
              <details open className="mt-4 rounded-2xl bg-white p-5"><summary className="cursor-pointer font-bold text-slate-800">The detailed interview, one question at a time</summary>
              <ParisWebsiteInterview onCreated={(website) => { setWebsites((current) => [website, ...current]); setShowInterview(false); }} />
              </details>
            )}
          </section>
        ) : null}

        <TemplateGallery />

        {websites.length === 0 ? (
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            <Link href="/apps/website-builder/import" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-brand-red-300 hover:shadow-md">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-red-50 text-brand-red-700"><Upload className="h-5 w-5" /></div>
              <h2 className="mt-4 text-xl font-black text-slate-950">Bring your existing website</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Import your website and existing content. PARIS will help redesign it while preserving your business information.</p>
              <span className="mt-5 inline-flex font-black text-brand-red-700 group-hover:underline">Start import →</span>
            </Link>

            <button type="button" onClick={() => setShowInterview(true)} disabled={cannotGenerate} className="group rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm hover:border-brand-red-300 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-red-50 text-brand-red-700"><Sparkles className="h-5 w-5" /></div>
              <h2 className="mt-4 text-xl font-black text-slate-950">Build a new website</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Describe your business and what you need. PARIS will guide the design and build without asking you to supply a repository, database, or hosting account.</p>
              <span className="mt-5 inline-flex font-black text-brand-red-700 group-hover:underline">Start with PARIS →</span>
            </button>

            <a href="#template-gallery" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-brand-red-300 hover:shadow-md">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-red-50 text-brand-red-700"><LayoutTemplate className="h-5 w-5" /></div>
              <h2 className="mt-4 text-xl font-black text-slate-950">Start from a template</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Pick from Elevate’s own complete templates — cleaning, barber, restaurant, nonprofit, retail, and more — each fully written and ready to make yours.</p>
              <span className="mt-5 inline-flex font-black text-brand-red-700 group-hover:underline">Browse templates →</span>
            </a>

            <button type="button" onClick={createWebsite} disabled={creating} className="group rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm hover:border-brand-red-300 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-red-50 text-brand-red-700"><Plus className="h-5 w-5" /></div>
              <h2 className="mt-4 text-xl font-black text-slate-950">Start from a blank website</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Skip the AI draft and open the editor with an empty site you shape yourself. You can ask PARIS for help from inside the editor at any time.</p>
              <span className="mt-5 inline-flex font-black text-brand-red-700 group-hover:underline">{creating ? 'Creating…' : 'Create a blank website →'}</span>
            </button>
          </div>
        ) : (
          <section className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {websites.map((site) => {
              const liveUrl = site.is_published ? site.publicUrl : null;
              const tenantUrl = site.is_published && site.publishedSubdomain ? tenantPublicSiteUrl(site.publishedSubdomain) : null;
              const isLegacy83 = site.site_name?.toLowerCase().includes('legacy 83');
              return (
                <article key={site.id} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${site.is_published ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{site.is_published ? 'Published' : 'Draft'}</span>
                      <h2 className="mt-4 text-xl font-black text-slate-900">{site.site_name || 'Untitled Website'}</h2>
                    </div>
                    <Globe2 className="h-6 w-6 text-brand-red-700" />
                  </div>
                  <div className="mt-4 space-y-1 text-sm text-slate-600">
                    <p>Draft address: {site.subdomain ? tenantPublicHost(site.subdomain) : 'Subdomain not selected'}</p>
                    {tenantUrl ? <p>Live address: {tenantPublicHost(site.publishedSubdomain!)}</p> : null}
                    <p>{site.is_published ? liveUrl ? 'Public tenant site is enabled' : 'Published address unavailable' : 'Private draft — not visible publicly'}</p>
                    {site.updated_at ? <p className="text-xs text-slate-400">Updated {new Date(site.updated_at).toLocaleString()}</p> : null}
                  </div>
                  {isLegacy83 && <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950"><strong>Integration checkpoint:</strong> The website project exists. GitHub repository linkage, dedicated Supabase access, application deployment and end-to-end tests must be verified separately before customer handoff. Published status alone is not proof of readiness.</div>}
                  <div className="mt-6 flex flex-wrap gap-2">
                    <Link href={`/apps/website-builder/edit/${site.id}`} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white"><Pencil className="h-4 w-4" /> Edit</Link>
                    {liveUrl && <a href={liveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700"><ExternalLink className="h-4 w-4" /> Preview on Elevate</a>}
                    {tenantUrl && <a href={tenantUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700"><Globe2 className="h-4 w-4" /> Custom subdomain</a>}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <div className="rounded-2xl border border-brand-red-200 bg-brand-red-50 p-6">
            <div className="flex items-center gap-2 text-brand-red-700"><Sparkles className="h-5 w-5" /><h2 className="text-lg font-black">Build another site with PARIS</h2></div>
            <p className="mt-2 text-sm leading-6 text-slate-700">Describe another business, program, service, or campaign. PARIS creates a separate draft instead of overwriting an existing site.</p>
            <button type="button" onClick={() => setShowInterview(true)} disabled={cannotGenerate} className="mt-4 inline-flex font-black text-brand-red-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60">Create another website →</button>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-black text-slate-900">Need more sites or advanced capacity?</h2>
            <p className="mt-2 text-sm text-slate-600">Compare Website Builder plans and organization-level platform options in the Store.</p>
            <div className="mt-4 flex flex-wrap gap-3"><Link href={plansUrl} className="font-bold text-brand-red-700 hover:underline">Compare Website Builder plans</Link><Link href="/store/plans" className="font-bold text-brand-red-700 hover:underline">Platform plans</Link></div>
          </div>
        </div>
        <section className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div>
            <h2 className="text-lg font-black text-slate-950">Need to create courses?</h2>
            <p className="mt-2 text-sm text-slate-700">Course Builder is a separate paid app with its own generation credits.</p>
          </div>
          <Link href="/store/course-builder" className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-900 hover:bg-slate-50">
            Explore Course Builder
          </Link>
        </section>
      </div>
    </main>
  );
}

export default WebsiteBuilderApp;
