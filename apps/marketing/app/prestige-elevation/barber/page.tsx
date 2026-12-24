import type { Metadata } from 'next';
import Link from 'next/link';
import HeroPicture from '@/components/marketing/HeroPicture';
import { HUB } from '@/lib/prestige-elevation/hub';

export const metadata: Metadata = {
  title: 'Prestige Barber and Beauty | Prestige Elevation Hub',
  description:
    'Prestige Barber and Beauty is part of the Prestige Elevation Hub and holds Elevate for Humanity\u2019s barbering and cosmetology apprenticeship programs. Prestige Elevation Barber and Beauty Institute, 6331 N Keystone Ave, Indianapolis.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/prestige-elevation/barber',
  },
};

export default function PrestigeBarberPage() {
  return (
    <main>
      <HeroPicture
        src="/images/pages/barber-shop-interior.webp"
        alt="A barber cutting a client's hair inside a barbershop"
        microLabel="Prestige Barber and Beauty"
        analyticsName="prestige-elevation-barber"
      />
      <div className="mx-auto max-w-5xl px-6 py-14">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">
        <Link className="underline" href="/prestige-elevation">
          {HUB.name}
        </Link>
      </p>
      <h1 className="mt-2 text-4xl font-black text-slate-950">Prestige Barber and Beauty</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-700">
        Prestige Barber and Beauty is the barber and beauty house of the Prestige Elevation Hub —
        and the program holder for Elevate for Humanity&rsquo;s barbering and cosmetology
        apprenticeship programs.
      </p>

      <section className="mt-12 border border-slate-200 px-6 py-6">
        <h2 className="text-2xl font-bold text-slate-950">Where Elevate barbers and cosmetologists train</h2>
        <p className="mt-3 max-w-3xl text-slate-700">
          Every barbering and cosmetology application at{' '}
          <Link className="font-semibold text-slate-950 underline" href="/about">
            Elevate for Humanity
          </Link>{' '}
          is held by Prestige Barber and Beauty. Students in these registered apprenticeship
          programs train on real clients under supervision, building the shop hours and the
          skills their Indiana license requires.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            className="inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
            href="/programs/barber-apprenticeship"
          >
            Barber Apprenticeship
          </Link>
          <Link
            className="inline-block rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-900"
            href="/programs/cosmetology-apprenticeship"
          >
            Cosmetology Apprenticeship
          </Link>
        </div>
      </section>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="border border-slate-200 px-6 py-6">
          <h2 className="text-2xl font-bold text-slate-950">Visit the shop</h2>
          <p className="mt-2 text-slate-700">
            Prestige Elevation Barber and Beauty Institute
            <br />
            6331 N Keystone Ave, Indianapolis, IN 46220
          </p>
          <p className="mt-4 text-slate-700">
            Monday: by appointment
            <br />
            Tuesday–Friday: 10 a.m.–7 p.m.
            <br />
            Saturday–Sunday: 10 a.m.–2 p.m., by appointment
          </p>
        </section>
        <section className="border border-slate-200 px-6 py-6">
          <h2 className="text-2xl font-bold text-slate-950">Book a client appointment</h2>
          <p className="mt-2 text-slate-700">
            Client appointments with the students and providers at the hub are booked through the
            Prestige Elevation Hub booking page. Choose your service, your provider, and your
            time — services appear there as they are published.
          </p>
          <Link
            className="mt-5 inline-block rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
            href="/prestige-elevation/services"
          >
            Book a Service
          </Link>
          <p className="mt-4 text-slate-700">
            Questions before you book?{' '}
            <Link className="font-semibold text-slate-950 underline" href="/contact">
              Contact our team
            </Link>
            .
          </p>
        </section>
      </div>

      <section className="mt-6 border border-slate-200 px-6 py-6">
        <h2 className="text-2xl font-bold text-slate-950">Part of the Prestige Elevation Hub</h2>
        <p className="mt-2 max-w-3xl text-slate-700">
          Prestige Barber and Beauty sits inside the {HUB.name} at {HUB.addressLines[0]},{' '}
          {HUB.addressLines[1]} — Elevate for Humanity&rsquo;s coworking space, where you can also
          book rooms and service appointments.
        </p>
        <Link
          className="mt-5 inline-block rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-900"
          href="/prestige-elevation"
        >
          Back to the Hub
        </Link>
      </section>
      </div>
    </main>
  );
}
