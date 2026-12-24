import type { Metadata } from 'next';
import Link from 'next/link';
import HeroPicture from '@/components/marketing/HeroPicture';
import { HUB, getHubDb, loadHubProviders, loadHubRooms, loadHubServices } from '@/lib/prestige-elevation/hub';

export const metadata: Metadata = {
  title: 'Prestige Elevation Hub | Elevate for Humanity Coworking, Rooms & Services',
  description:
    'The Prestige Elevation Hub is Elevate for Humanity\u2019s coworking space in downtown Indianapolis: 10 rooms at 120 East Market Street, Suite 560. Book a room, book a service appointment, and visit Prestige Barber and Beauty.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/prestige-elevation',
  },
};

export const dynamic = 'force-dynamic';

export default async function PrestigeElevationHubPage() {
  let rooms: Awaited<ReturnType<typeof loadHubRooms>> = [];
  let services: Awaited<ReturnType<typeof loadHubServices>> = [];
  let providers: Awaited<ReturnType<typeof loadHubProviders>> = [];
  let unavailable = false;
  try {
    const db = await getHubDb();
    [rooms, services, providers] = await Promise.all([
      loadHubRooms(db),
      loadHubServices(db),
      loadHubProviders(db),
    ]);
  } catch {
    unavailable = true;
  }
  const bookableProviders = providers.filter((provider) => provider.windows.length > 0);
  const nothingConfigured = rooms.length === 0 && services.length === 0;

  return (
    <main>
      <HeroPicture
        src="/images/programs/workforce-readiness-hero.webp"
        alt="Professionals in a workshop session seated around tables in a bright meeting space"
        microLabel="Prestige Elevation Hub"
        analyticsName="prestige-elevation"
      />
      <div className="mx-auto max-w-5xl px-6 py-14">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">{HUB.spaceName}</p>
      <h1 className="mt-2 text-4xl font-black text-slate-950">{HUB.name}</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-700">
        {HUB.addressLines[0]}, {HUB.addressLines[1]}. Book a coworking room, or book a service
        appointment with one of the students and providers working at the hub.
      </p>

      <section className="mt-12 border border-slate-200 px-6 py-6">
        <h2 className="text-2xl font-bold text-slate-950">Elevate for Humanity&rsquo;s home in downtown Indianapolis</h2>
        <p className="mt-3 max-w-3xl text-slate-700">
          The Prestige Elevation Hub is the coworking home of{' '}
          <Link className="font-semibold text-slate-950 underline" href="/about">
            Elevate for Humanity
          </Link>
          , the workforce training and registered apprenticeship platform. The {HUB.spaceName}{' '}
          offers 10 rooms at {HUB.addressLines[0]}, {HUB.addressLines[1]} — workspace for the
          businesses, students, and program holders who work with Elevate every day. Day-to-day
          operations at the hub are run by Paul McIntosh, Executive Director.
        </p>
        <p className="mt-3 max-w-3xl text-slate-700">
          The hub is also where Elevate students train with real clients. When you book a service
          appointment here, you are sitting with a student or provider building their hours toward
          a credential.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            className="inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
            href="/programs"
          >
            Explore Elevate Programs
          </Link>
          <Link
            className="inline-block rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-900"
            href="/about"
          >
            About Elevate for Humanity
          </Link>
        </div>
      </section>

      {unavailable ? (
        <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
          Booking is unavailable right now. Please try again shortly.
        </p>
      ) : (
        <>
          {nothingConfigured ? (
            <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
              Online booking for the hub is being set up. Rooms and services will appear here as
              they are published. For help in the meantime,{' '}
              <Link className="font-semibold text-slate-950 underline" href="/contact">
                contact our team
              </Link>
              .
            </p>
          ) : null}
          <div className="mt-12 grid gap-6 md:grid-cols-2">
            <section className="border border-slate-200 px-6 py-6">
              <h2 className="text-2xl font-bold text-slate-950">Book a Room</h2>
              <p className="mt-2 text-slate-700">
                {rooms.length > 0
                  ? `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} at the coworking space, with pricing shown before you book.`
                  : 'Rooms will appear here as they are published.'}
              </p>
              <Link
                className="mt-5 inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
                href="/prestige-elevation/rooms"
              >
                See Rooms
              </Link>
            </section>
            <section className="border border-slate-200 px-6 py-6">
              <h2 className="text-2xl font-bold text-slate-950">Book a Service</h2>
              <p className="mt-2 text-slate-700">
                {services.length > 0
                  ? `${services.length} ${services.length === 1 ? 'service' : 'services'} offered by ${bookableProviders.length} ${bookableProviders.length === 1 ? 'student or provider' : 'students and providers'} at the hub. Choose your service, your provider, and your time.`
                  : 'Services will appear here as they are published.'}
              </p>
              <Link
                className="mt-5 inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
                href="/prestige-elevation/services"
              >
                See Services
              </Link>
            </section>
          </div>
        </>
      )}

      <section className="mt-6 border border-slate-200 px-6 py-6">
        <h2 className="text-2xl font-bold text-slate-950">Prestige Barber and Beauty</h2>
        <p className="mt-2 max-w-3xl text-slate-700">
          Prestige Barber and Beauty is part of the Prestige Elevation Hub and holds Elevate for
          Humanity&rsquo;s barbering and cosmetology apprenticeship programs — the students
          training there learn on real clients, in a real shop.
        </p>
        <Link
          className="mt-5 inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
          href="/prestige-elevation/barber"
        >
          Visit Prestige Barber and Beauty
        </Link>
      </section>
      </div>
    </main>
  );
}
