import { logger } from '@/lib/logger';
import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { BEAUTY_TRADES } from '@/lib/programs/beauty-trade-navigation';
import { getHostShopNetwork } from '@/lib/programs/host-shop-network';
import { matchesHostShopProgram } from '@/lib/programs/host-shop-programs';
import { getFeaturedHostPartnerBySlug } from '@/lib/apprenticeship-programs/host-partners';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Become a Host Shop | Elevate for Humanity',
  description:
    'Host an Elevate for Humanity apprentice in your barbershop or salon. You train them your way — Elevate handles the program paperwork. Joining the Host Shop network is free.',
  alternates: { canonical: 'https://www.elevateforhumanity.org/partners/host-shops' },
  robots: { index: true, follow: true },
};

const APPLY_HREF = '/partners/host-shop/apply';
const PHONE_DISPLAY = '(317) 760-7908';
const PHONE_HREF = 'tel:+13177607908';

export default async function HostShopsPage() {
  const shops = await getHostShopNetwork().catch(cause => {
    logger.error('[host-shop-directory] approved roster unavailable', cause);
    return null;
  });
  const alphabetical = [...(shops ?? [])].sort((left, right) => left.name.localeCompare(right.name) || left.city.localeCompare(right.city));
  const salonSaloon = getFeaturedHostPartnerBySlug('salon-saloon');

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <header className="px-4 pt-14 sm:pt-20">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-700">Elevate for Humanity · Host Shop Network</p>
          <h1 className="mt-4 max-w-4xl text-4xl font-black leading-tight tracking-tight sm:text-6xl">
            Your next great hire could be training in your shop right now.
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-700">
            Host an Elevate for Humanity apprentice and you get motivated help learning your trade, your standards, your
            way — while Elevate handles the program paperwork. Barbershops, salons, and trade shops across Indiana are
            already doing it. Joining the network is free.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              href={APPLY_HREF}
              className="inline-flex min-h-12 items-center rounded-xl bg-red-700 px-6 font-bold text-white hover:bg-red-800"
            >
              Apply to Become a Host Shop — Free
            </Link>
            <a href={PHONE_HREF} className="inline-flex min-h-12 items-center rounded-xl border border-slate-300 px-6 font-bold text-slate-900 hover:bg-slate-50">
              Call {PHONE_DISPLAY}
            </a>
          </div>
          <div className="relative mt-10 aspect-[16/8] overflow-hidden rounded-2xl">
            <Image
              src="/images/partners/salon-saloon/team-commercial-2026.webp"
              alt="The Salon Saloon team in front of the salon sign at their South Bend host salon"
              fill
              sizes="(min-width: 1152px) 1152px, 100vw"
              className="object-cover"
              priority
            />
          </div>
          <p className="mt-3 text-sm text-slate-500">Salon Saloon in South Bend — an Elevate for Humanity host shop, where cosmetology apprentices train on a real salon floor.</p>
        </div>
      </header>

      <section className="px-4 py-14 sm:py-16" aria-labelledby="what-is-heading">
        <div className="mx-auto max-w-6xl">
          <h2 id="what-is-heading" className="text-3xl font-black tracking-tight sm:text-4xl">What is a host shop?</h2>
          <div className="mt-5 max-w-3xl space-y-5 text-lg leading-8 text-slate-700">
            <p>
              A host shop is a licensed barbershop, salon, or trade business that takes on a registered apprentice from
              Elevate for Humanity. The apprentice trains in your shop, on your floor, under your licensed
              professionals — learning the real work with real clients, not just classroom theory.
            </p>
            <p>
              Elevate for Humanity is the apprenticeship sponsor. We handle the program paperwork and the registered
              apprenticeship administration: enrollment, related instruction, training records, and progress
              tracking. You provide the workplace, the supervision, and the standards your shop runs on.
            </p>
          </div>

          <h2 className="mt-14 text-3xl font-black tracking-tight sm:text-4xl">What your shop gets</h2>
          <div className="mt-5 max-w-3xl space-y-5 text-lg leading-8 text-slate-700">
            <p>
              <strong className="text-slate-950">Help that is learning your way.</strong> Your apprentice is trained to
              your shop&apos;s standards from day one — how you greet clients, how you keep a station, how you do the
              work. Shops in the network are building their own future hires instead of competing for whoever is
              available.
            </p>
            <p>
              <strong className="text-slate-950">The paperwork handled for you.</strong> Program enrollment, related
              instruction, documented training hours, and competency records run through Elevate. You approve your
              apprentice&apos;s hours and competencies through the host shop portal — you are not chasing forms.
            </p>
            <p>
              <strong className="text-slate-950">A voice in the training.</strong> As the host, you confirm placement,
              schedule, and supervision before training begins, and you sign off on the skills your apprentice
              demonstrates in your shop.
            </p>
          </div>

          <h2 className="mt-14 text-3xl font-black tracking-tight sm:text-4xl">How it works</h2>
          <div className="mt-5 max-w-3xl space-y-5 text-lg leading-8 text-slate-700">
            <p>
              <strong className="text-slate-950">Apply.</strong> The application is free and takes a few minutes. Tell
              us about your shop, your license, and the trade you want to host.
            </p>
            <p>
              <strong className="text-slate-950">Get approved.</strong> Elevate reviews your shop and confirms it as a
              host location for the apprenticeship program.
            </p>
            <p>
              <strong className="text-slate-950">Meet your apprentice.</strong> Placement, schedule, and supervision
              are confirmed with you before training starts. Nothing begins in your shop without your sign-off.
            </p>
            <p>
              <strong className="text-slate-950">Train them your way.</strong> Your apprentice works and learns in your
              shop while Elevate delivers the related instruction and keeps the training record. You approve hours and
              competencies as they progress.
            </p>
          </div>

          <h2 className="mt-14 text-3xl font-black tracking-tight sm:text-4xl">Funding, in plain words</h2>
          <div className="mt-5 max-w-3xl space-y-5 text-lg leading-8 text-slate-700">
            <p>
              Joining the Host Shop network costs nothing. There are no fees and no tiers to buy into — onboarding is
              free.
            </p>
            <p>
              Shops ask us about funding openly, and we answer openly. Before any apprentice is placed, Elevate walks
              you through the full picture for that program: the program cost, any weekly amounts, and exactly what the
              shop pays the apprentice. In barbering, for example, the shop-paid apprentice wage starts at $8.00 an
              hour and steps up as the apprentice progresses. You see the numbers for your trade before you commit to
              anything.
            </p>
          </div>
        </div>
      </section>

      {salonSaloon && (
        <section className="border-t border-slate-200 px-4 py-14 sm:py-16" aria-labelledby="featured-shop-heading">
          <div className="mx-auto max-w-6xl">
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-red-700">Featured host shop</p>
            <h2 id="featured-shop-heading" className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Salon Saloon — South Bend, Indiana
            </h2>
            <div className="mt-6 grid items-start gap-8 lg:grid-cols-2">
              <div className="relative aspect-[3/4] overflow-hidden rounded-2xl">
                <Image
                  src="/images/partners/salon-saloon/team-interior-enhanced-2026.webp"
                  alt="Salon Saloon team inside the salon, surrounded by styling stations and mirrors"
                  fill
                  sizes="(min-width: 1024px) 560px, 100vw"
                  className="object-cover"
                />
              </div>
              <div>
                <div className="space-y-5 text-lg leading-8 text-slate-700">
                  <p>
                    Salon Saloon is a working salon on South Bend Avenue — an open service floor, professional styling
                    stations, and a team that serves clients every day. It is also an Elevate for Humanity host salon,
                    where cosmetology apprentices train hands-on in the real environment.
                  </p>
                  <p>
                    In a host salon like this one, apprentices learn how to prepare and sanitize a station, disinfect
                    tools, run a professional client consultation, evaluate hair and scalp needs, and build supervised
                    skills in cutting, coloring, styling, and finishing — along with the workplace routines every
                    professional is expected to master: safety, organization, communication, and scheduling.
                  </p>
                  <p>
                    That is what hosting looks like: your floor, your team, your standards — and an apprentice growing
                    into them.
                  </p>
                </div>
                <div className="relative mt-8 aspect-[3/4] max-w-sm overflow-hidden rounded-2xl">
                  <Image
                    src="/images/partners/salon-saloon/team-studio.webp"
                    alt="Salon Saloon team in the studio service area of the salon"
                    fill
                    sizes="(min-width: 1024px) 384px, 100vw"
                    className="object-cover"
                  />
                </div>
                <Link href="/host-shops/salon-saloon" className="mt-6 inline-block font-bold text-blue-900 underline underline-offset-4">
                  See Salon Saloon&apos;s host shop profile
                </Link>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="border-t border-slate-200 px-4 py-14 sm:py-16" aria-labelledby="network-heading">
        <div className="mx-auto max-w-6xl">
          <h2 id="network-heading" className="text-3xl font-black tracking-tight sm:text-4xl">Shops already hosting with us</h2>
          <p className="mt-5 max-w-3xl text-lg leading-8 text-slate-700">
            Executive Cuts, DBO Hair Studios, Kountry Kutz, Top Shelf Barber Lounge, and B-52&apos;s Barber Shop are
            among the businesses already training Elevate apprentices in their shops — and the network is growing across
            Indiana. Browse the trade directories below to see approved host shops, their photos, and their profiles.
          </p>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {BEAUTY_TRADES.map(trade => {
              const count = shops?.filter(shop => matchesHostShopProgram(shop, trade.programSlug)).length;
              return (
                <article key={trade.key} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  {count !== undefined && (
                    <p className="text-xs font-extrabold uppercase tracking-widest text-red-700">{count} approved {count === 1 ? 'location' : 'locations'}</p>
                  )}
                  <h3 className="mt-2 text-xl font-black">{trade.label}</h3>
                  <p className="mt-2 flex-1 text-sm leading-6 text-slate-700">{trade.description}</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Link href={trade.hostHref} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-slate-950 px-5 text-sm font-bold text-white hover:bg-slate-800">View {trade.label} Host Shops →</Link>
                    <Link href={trade.programHref} className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-5 text-sm font-bold text-slate-900 hover:bg-slate-50">Explore training</Link>
                  </div>
                </article>
              );
            })}
          </div>
          <Link href="/apprenticeships/indiana" className="mt-8 inline-block font-bold text-blue-900 underline underline-offset-4">
            Search the Indiana map and directory
          </Link>
        </div>
      </section>

      <section id="all-approved-host-shops" className="border-t border-slate-200 px-4 py-12" aria-labelledby="all-approved-host-shops-heading">
        <div className="mx-auto max-w-6xl">
          <h2 id="all-approved-host-shops-heading" className="text-3xl font-black tracking-tight">All approved Host Shops</h2>
          <p className="mt-3 max-w-3xl text-slate-700">Every approved shop in the public directory is listed here once. A shop may be approved for more than one trade. Current placement availability is confirmed separately.</p>
          {!shops && (
            <p role="status" className="mt-4">
              Host shop listings are temporarily unavailable.{' '}
              <Link href="/contact" className="underline">Contact admissions about placement</Link>
            </p>
          )}
          <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {alphabetical.map(shop => {
              const trades = BEAUTY_TRADES.filter(trade => matchesHostShopProgram(shop, trade.programSlug));
              const location = [shop.city, shop.state].filter(Boolean).join(', ');
              return (
                <li key={shop.slug} className="min-w-0 rounded-lg border border-slate-200 px-3 py-2">
                  <Link href={`/host-shops/${shop.slug}`} className="inline-flex min-h-11 items-center break-words text-sm font-bold text-blue-900 underline underline-offset-4">
                    {shop.name}
                  </Link>
                  {location ? <p className="text-sm text-slate-700">{location}</p> : null}
                  {trades.length ? <p className="mt-1 text-sm text-slate-700">{trades.map(trade => trade.label).join(' · ')}</p> : null}
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className="border-t border-slate-200 px-4 py-14 sm:py-16" aria-labelledby="cta-heading">
        <div className="mx-auto max-w-6xl">
          <h2 id="cta-heading" className="text-3xl font-black tracking-tight sm:text-4xl">Put an apprentice to work in your shop</h2>
          <p className="mt-5 max-w-3xl text-lg leading-8 text-slate-700">
            Applying is free, and there is no obligation. Tell us about your shop today, or call us and ask anything —
            including the funding questions. We would rather show you the numbers than make you wonder about them.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              href={APPLY_HREF}
              className="inline-flex min-h-12 items-center rounded-xl bg-red-700 px-6 font-bold text-white hover:bg-red-800"
            >
              Apply to Become a Host Shop — Free
            </Link>
            <a href={PHONE_HREF} className="inline-flex min-h-12 items-center rounded-xl border border-slate-300 px-6 font-bold text-slate-900 hover:bg-slate-50">
              Call {PHONE_DISPLAY}
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
