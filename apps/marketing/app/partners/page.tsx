import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PublicEditorialHero } from '@/components/marketing/PublicEditorialHero';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { VerifiedVendorLogos } from '@/components/marketing/VerifiedVendorLogos';

export const metadata: Metadata = {
  title: 'Employer & Workforce Partnerships',
  description: 'Explore employer, workforce agency, training provider, and host shop partnerships with Elevate for Humanity.',
  alternates: { canonical: 'https://www.elevateforhumanity.org/partners' },
};

const partnerships = [
  { title: 'Employers', text: 'Connect with candidates, post open positions, and discuss your workforce training needs.', href: '/employers', action: 'Explore employer services', image: '/images/pages/about-employer-partners.webp', alt: 'Illustrative employer and workforce collaboration scene' },
  { title: 'Workforce agencies', text: 'Explore participant referrals, program requirements, and workforce coordination.', href: '/for-agencies', action: 'Explore agency partnerships', image: '/images/programs/refresh-20261101/business.webp', alt: 'Illustrative workforce planning scene' },
  { title: 'Training providers', text: 'Apply to deliver training through the program-holder network. Share your programs, credentials, and delivery capacity for review.', href: '/apply/program-holder', action: 'Apply as a program holder', image: '/images/about-training-20261102.webp', alt: 'Illustrative adult career education scene' },
  { title: 'Host shops & salons', text: 'Find or become a host shop. Connect related instruction with supervised on-the-job learning in barber and beauty apprenticeships.', href: '/partners/host-shops', action: 'Find or become a host shop', image: '/images/programs/refresh-20261101/beauty.webp', alt: 'Illustrative barber and beauty training scene' },
  { title: 'Refer a student', text: 'Know someone who could benefit from career training? Refer a student and we will help them find the right program and funding path.', href: '/partners/referral', action: 'Refer a student', image: '/images/pages/partners-refer-student-2026.webp', alt: 'Illustrative scene of a community member introducing a friend to a training advisor at a career center welcome desk' },
  { title: 'Partner directory', text: 'Browse the directory of Elevate partner organizations, training providers, and host shops.', href: '/partner-directory', action: 'Browse the partner directory', image: '/images/pages/about-employer-partners.webp', alt: 'Illustrative employer and workforce collaboration scene' },
];

export default function PartnersPage() {
  return <main className="min-h-screen bg-white text-slate-950">
    <div className="mx-auto max-w-6xl px-4 py-3"><Breadcrumbs items={[{ label: 'Partnerships' }]} /></div>
    <PublicEditorialHero eyebrow="Employer & workforce partnerships" title="Build opportunity together." description="Choose the partnership that fits your organization. We connect employers, workforce agencies, training providers, and host shops with career education and practical support." image="/images/programs/refresh-20261101/employers.webp" imageAlt="Illustrative scene of workforce partners collaborating">
      <Link href="#partnership-options" className="inline-flex min-h-11 items-center rounded-lg bg-brand-red-700 px-5 py-3 font-bold text-white hover:bg-brand-red-800">Find your partnership</Link>
      <Link href="/contact" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-5 py-3 font-bold text-slate-950">Talk with our team</Link>
    </PublicEditorialHero>
    <section id="partnership-options" className="mx-auto max-w-6xl scroll-mt-6 px-4 py-12">
      <h2 className="mb-7 text-3xl font-bold">Where does your organization fit?</h2>
      <div className="grid gap-6 md:grid-cols-2">{partnerships.map(item => <article key={item.title} className="overflow-hidden rounded-2xl border border-slate-200">
        <div className="relative aspect-[2/1]"><Image src={item.image} alt={item.alt} fill sizes="(min-width: 768px) 50vw, 100vw" className="object-cover" /></div>
        <div className="p-6"><h3 className="text-2xl font-bold">{item.title}</h3><p className="mt-3 leading-7 text-slate-700">{item.text}</p><Link href={item.href} className="mt-4 inline-flex min-h-11 items-center gap-2 font-bold text-brand-red-700 hover:underline">{item.action} <ArrowRight className="h-4 w-4" /></Link></div>
      </article>)}</div>
    </section>
    <VerifiedVendorLogos />
    <section className="mx-auto max-w-6xl px-4 py-12">
      <h2 className="text-3xl font-bold">Our partner network</h2>
      <p className="mt-3 max-w-3xl leading-7 text-slate-700">Elevate for Humanity delivers training with workforce agencies, credential providers, training partners, and host shops. The organizations below hold active agreements, program assignments, or testing and curriculum relationships with us.</p>
      <div className="mt-8 flex flex-wrap items-start gap-x-10 gap-y-6">
        {[
          { name: 'CareerOneStop', src: '/images/careeronestop-logo.png', width: 129, height: 91 },
          { name: 'DBO Hair Studios', src: '/images/host-shops/dbo-hair-studios/logo.png', width: 500, height: 500 },
          { name: 'Executive Cuts', src: '/images/host-shops/executivecutz/logo.jpg', width: 1320, height: 1011 },
          { name: 'Style and Scissors Salon', src: '/images/partners/style-and-scissor-salon/logo.webp', width: 1200, height: 1200 },
        ].map((logo) => (
          <figure key={logo.name} className="w-32">
            <div className="flex h-20 items-center">
              <Image src={logo.src} alt={`${logo.name} logo`} width={logo.width} height={logo.height} className="max-h-20 w-auto object-contain" />
            </div>
            <figcaption className="mt-2 text-sm font-semibold text-slate-700">{logo.name}</figcaption>
          </figure>
        ))}
      </div>
      <div className="mt-12 grid gap-10 md:grid-cols-2">
        <div>
          <h3 className="text-xl font-bold">Workforce &amp; public partners</h3>
          <ul className="mt-4 space-y-3 leading-7 text-slate-700">
            <li><strong className="text-slate-950">EmployIndy</strong> — Marion County workforce development board providing WIOA funding and career services.</li>
            <li><strong className="text-slate-950">WorkOne Centers</strong> — Indiana&apos;s one-stop career centers providing employment services and training referrals.</li>
            <li><strong className="text-slate-950">Indiana Department of Workforce Development (DWD)</strong> — State agency overseeing workforce programs, INTraining, and the Workforce Ready Grant.</li>
            <li><strong className="text-slate-950">Indiana Department of Education (DOE)</strong> — State education agency providing program recognition and oversight.</li>
            <li><strong className="text-slate-950">Marion County Community Corrections</strong> — Partner for justice-involved individuals seeking career training and employment.</li>
            <li><strong className="text-slate-950">Job Ready Indy (JRI)</strong> — Funding partner for reentry and second-chance employment programs.</li>
          </ul>
        </div>
        <div>
          <h3 className="text-xl font-bold">Credential &amp; curriculum partners</h3>
          <ul className="mt-4 space-y-3 leading-7 text-slate-700">
            <li><strong className="text-slate-950">Certiport</strong> — Authorized Testing Center for Microsoft Office Specialist, IC3 Digital Literacy, and Adobe certifications.</li>
            <li><strong className="text-slate-950">ESCO Institute</strong> — EPA Section 608 certification testing, proctored in-house.</li>
            <li><strong className="text-slate-950">National Retail Federation (NRF Rise Up)</strong> — Customer service and retail industry certifications.</li>
            <li><strong className="text-slate-950">CareerSafe</strong> — OSHA safety training and certification programs.</li>
            <li><strong className="text-slate-950">American Red Cross</strong> — CPR and First Aid training.</li>
          </ul>
        </div>
        <div>
          <h3 className="text-xl font-bold">Training partners</h3>
          <ul className="mt-4 space-y-3 leading-7 text-slate-700">
            <li><strong className="text-slate-950">Achieve Training Institute</strong> — Certified Nursing Assistant (CNA) training.</li>
            <li><strong className="text-slate-950">Center of Destiny</strong> — Business, bookkeeping, tax, and administrative programs.</li>
            <li><strong className="text-slate-950">Ameco&apos;s Enterprise</strong> — Information technology programs.</li>
            <li><strong className="text-slate-950">Enchanted Hearts Training Institute</strong> — CNA, Qualified Medication Aide (QMA), and home health aide programs.</li>
            <li><strong className="text-slate-950">The CDL Academy</strong> — Commercial driver&apos;s license training.</li>
            <li><strong className="text-slate-950">KBE Global Workforce</strong> — Workforce readiness programs in Northwest Indiana.</li>
            <li><strong className="text-slate-950">INDY ON DEMAND SERVICES</strong> — HVAC training.</li>
            <li><strong className="text-slate-950">Prestige Elevation Barber and Beauty Institute</strong> — Barber and beauty apprenticeships.</li>
            <li><strong className="text-slate-950">Mesmerized by Beauty Cosmetology Academy</strong> — Nail technician and esthetician programs.</li>
          </ul>
        </div>
        <div>
          <h3 className="text-xl font-bold">Host shops &amp; salons</h3>
          <p className="mt-4 leading-7 text-slate-700">B-52&apos;s Barber Shop, Cals Kutz Studio, DBO Hair Studios, Executive Cuts, Generations Wedding Co / Cat Eye Collective, J Noelle &amp; Co., Kountry Kutz Barbershop, Mesmerized by Beauty Cosmetology Academy, Paola Petit Studio, Salon Saloon, and Style and Scissors Salon host supervised on-the-job learning for barber and beauty apprentices.</p>
        </div>
      </div>
    </section>
    <section className="bg-slate-50 px-4 py-12"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6"><div><h2 className="text-2xl font-bold">Looking for the workforce platform?</h2><p className="mt-3 max-w-2xl leading-7 text-slate-700">Explore the technology, portal options, and licensing plans supporting training organizations.</p></div><Link href="/platform" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-red-700 px-5 py-3 font-bold text-white hover:bg-brand-red-800">Explore the platform <ArrowRight className="h-4 w-4" /></Link></div></section>
  </main>;
}
