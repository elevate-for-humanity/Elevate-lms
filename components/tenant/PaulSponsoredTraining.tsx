/* eslint-disable @next/next/no-img-element */
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

const ELEVATE = 'https://www.elevateforhumanity.org';
export const ELEVATE_TRAINING_APPLY = ELEVATE + '/apply';

const PROGRAMS = {
  'Barber Apprenticeship': { slug: 'barber-apprenticeship', description: 'Explore the registered barber apprenticeship, host shop placement and program requirements.' },
  'Bookkeeping & QuickBooks': { slug: 'bookkeeping', description: 'Explore bookkeeping, accounting and financial literacy. Check the program page for current enrollment availability.' },
  'Business Management': { slug: 'business-administration', title: 'Business & Entrepreneurship', description: 'Explore business operations, management and entrepreneurship training.' },
  'Business Start-Up': { slug: 'business-administration', title: 'Business & Entrepreneurship', description: 'Explore business operations, management and entrepreneurship training.' },
  'CDL Training': { slug: 'cdl-training', description: 'Explore Class A and Class B commercial driver training and application requirements.' },
  'Cosmetology': { slug: 'cosmetology-apprenticeship', description: 'Explore cosmetology apprenticeship training and current host shop placement availability.' },
  'HVAC Certification': { slug: 'hvac-technician', description: 'Explore heating, ventilation, air conditioning and certification training.' },
  'Medical Assistant': { slug: 'medical-assistant', description: 'Explore clinical and administrative training for medical office careers.' },
  'Peer Recovery Specialist': { slug: 'peer-recovery-specialist', description: 'Explore peer recovery training, prerequisites and credential pathways.' },
} as const;

type ProgramTitle = keyof typeof PROGRAMS;
const text = (value: unknown) => typeof value === 'string' ? value : '';

/** Owner-requested sponsorship rules for this published marketing site;
 * keep Paul's independent contact and recruiting pages, images and copy,
 * but route training calls-to-action to Elevate and avoid stale funding promises.
 */
export function applyPaulMarketingRequirements(config: TenantSiteConfig): TenantSiteConfig {
  return {
    ...config,
    pages: config.pages?.map(page => ({
      ...page,
      sections: page.sections.map(section => {
        const c = { ...section.content };
        const application = (label: unknown) => /\b(apply|start (your )?(career )?training)\b/i.test(text(label));
        if (application(c.buttonText)) c.buttonHref = ELEVATE_TRAINING_APPLY;
        if (application(c.secondaryButtonText)) c.secondaryButtonHref = ELEVATE_TRAINING_APPLY;
        if (section.id === 'services_programs' && Array.isArray(c.items)) {
          const seen = new Set<string>();
          c.items = c.items.flatMap((entry: unknown) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
            const item = entry as Record<string, unknown>;
            const title = text(item.title);
            const program = Object.hasOwn(PROGRAMS, title) ? PROGRAMS[title as ProgramTitle] : undefined;
            // CNA is intentionally excluded and duplicate business links collapse.
            // Preserve any unrelated future owner-authored cards.
            if (/\bCNA\b|certified nursing assistant|nurse aide/i.test(title)) return [];
            if (!program) return [entry];
            if (seen.has(program.slug)) return [];
            seen.add(program.slug);
            return [{ ...item, title: 'title' in program ? program.title : title,
              href: ELEVATE + '/programs/' + program.slug, buttonText: 'View training',
              description: program.description }];
          });
          c.text = 'Training is offered through Elevate for Humanity. Visit the individual program pages for current availability, requirements and application options. Funding and eligibility are separately determined; no approval is guaranteed.';
        } else if (Array.isArray(c.items) && section.settings?.layout === 'choices') {
          c.items = c.items.map(entry => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
            const item = entry as Record<string, unknown>;
            return application(item.buttonText) || /prospective students/i.test(text(item.label))
              ? { ...item, href: ELEVATE_TRAINING_APPLY } : item;
          });
        }
        return { ...section, content: c };
      }),
    })),
  };
}

export function PaulSponsorBanner() {
  return <div className="border-b border-black/10 bg-white">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3">
      <a href={ELEVATE + '/'} className="inline-flex items-center gap-3 text-sm font-bold text-slate-900">
        <img src={ELEVATE + '/images/logo.png'} width={48} height={48} className="h-12 w-12 object-contain" alt="Elevate for Humanity logo" />
        <span>Sponsored by Elevate for Humanity</span>
      </a>
      <a href={ELEVATE_TRAINING_APPLY} className="rounded-full border border-current px-4 py-2 text-sm font-bold text-slate-900">Start training with Elevate</a>
    </div>
  </div>;
}

const featured = [
  { title: 'Bookkeeping & QuickBooks', slug: 'bookkeeping', apply: null },
  { title: 'CDL Training', slug: 'cdl-training', apply: '/apply?program=cdl-training' },
  { title: 'Business & Entrepreneurship', slug: 'business-administration', apply: '/apply/student?program=business-administration' },
  { title: 'HVAC Certification', slug: 'hvac-technician', apply: '/apply/student?program=hvac-technician' },
] as const;

export function PaulSponsoredTraining({ narrate = false }: { narrate?: boolean }) {
  return <section id="elevate-training" className="mx-auto max-w-7xl px-5 py-14 sm:px-6" aria-labelledby="elevate-training-heading"
    {...(narrate ? { 'data-scroll-narration': '', 'data-narration-voice': 'warm', 'data-narration-style': 'assistant', 'data-narration': 'Start your training with Elevate for Humanity. Explore bookkeeping, CDL training, business and entrepreneurship, and HVAC certification. Each program page explains current availability and application requirements.' } : {})}>
    <p className="text-sm font-bold uppercase tracking-wider">Sponsored training opportunities</p>
    <h2 id="elevate-training-heading" className="mt-3 text-3xl font-black">Start your training with Elevate for Humanity</h2>
    <p className="mt-3 text-slate-600">Choose a program to see requirements, current enrollment options and application steps on Elevate’s website.</p>
    <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {featured.map(program => <article key={program.slug} className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="font-black">{program.title}</h3>
        <a href={ELEVATE + '/programs/' + program.slug} className="mt-3 inline-flex font-bold underline underline-offset-4">View program details</a>
        {program.apply ? <div><a href={ELEVATE + program.apply} className="mt-2 inline-flex font-bold underline underline-offset-4">Start application</a></div> : <p className="mt-2 text-sm text-slate-600">Check current enrollment availability.</p>}
      </article>)}
    </div>
    <a href={ELEVATE + '/programs'} className="mt-6 inline-flex font-bold underline underline-offset-4">Explore all Elevate programs</a>
  </section>;
}
