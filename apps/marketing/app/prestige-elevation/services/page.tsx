import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { HUB, getHubDb, loadHubProviders, loadHubServices } from '@/lib/prestige-elevation/hub';
import { formatMoney } from '../format';
import ServiceBookingWidget from '../ServiceBookingWidget';

export const metadata: Metadata = {
  title: 'Book a Service | Prestige Elevation Hub',
  description:
    'Book client appointments with the students and providers at the Prestige Elevation Hub, 120 East Market Street, Suite 560, Indianapolis. Choose a service, a provider, and a time.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/prestige-elevation/services',
  },
};

export const dynamic = 'force-dynamic';

export default async function HubServicesPage() {
  let services: Awaited<ReturnType<typeof loadHubServices>> = [];
  let providers: Awaited<ReturnType<typeof loadHubProviders>> = [];
  let unavailable = false;
  try {
    const db = await getHubDb();
    [services, providers] = await Promise.all([loadHubServices(db), loadHubProviders(db)]);
  } catch {
    unavailable = true;
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-14">
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">
        <Link className="underline" href="/prestige-elevation">
          {HUB.name}
        </Link>
      </p>
      <h1 className="mt-2 text-4xl font-black text-slate-950">Book a Service</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-700">
        Client appointments with the students and providers at the hub, {HUB.addressLines[0]},{' '}
        {HUB.addressLines[1]}. Choose a service, choose who you want to see, and pick a time that
        works for you.
      </p>

      {unavailable ? (
        <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
          Service booking is unavailable right now. Please try again shortly.
        </p>
      ) : services.length === 0 ? (
        <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
          No services are published for booking yet. Services will appear here as they are added.
          For help in the meantime,{' '}
          <Link className="font-semibold text-slate-950 underline" href="/contact">
            contact our team
          </Link>
          .
        </p>
      ) : (
        <div className="mt-10 space-y-8">
          {services.map((service) => {
            const offering = providers.filter(
              (provider) => provider.serviceIds.includes(service.id) && provider.windows.length > 0,
            );
            const priced = service.priceCents != null;
            return (
              <article key={service.id} className="border border-slate-200 px-6 py-6">
                <h2 className="text-2xl font-bold text-slate-950">{service.name}</h2>
                {service.description && <p className="mt-2 text-slate-700">{service.description}</p>}
                <dl className="mt-3 space-y-1 text-slate-700">
                  <div>
                    <dt className="inline font-semibold">Duration: </dt>
                    <dd className="inline">{service.durationMinutes} minutes</dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold">Price: </dt>
                    <dd className="inline">
                      {priced
                        ? service.priceCents === 0
                          ? 'No charge'
                          : formatMoney(service.priceCents as number)
                        : 'Pricing has not been published for this service yet.'}
                    </dd>
                  </div>
                </dl>
                {offering.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-4">
                    {offering
                      .filter((provider) => provider.photoUrl)
                      .map((provider) => (
                        <figure key={provider.id} className="w-28">
                          <Image
                            src={provider.photoUrl as string}
                            alt={provider.displayName}
                            width={112}
                            height={112}
                            className="h-28 w-28 object-cover"
                          />
                          <figcaption className="mt-1 text-center text-sm text-slate-700">
                            {provider.displayName}
                          </figcaption>
                        </figure>
                      ))}
                  </div>
                )}
                {priced ? (
                  <ServiceBookingWidget
                    serviceId={service.id}
                    providers={offering.map((provider) => ({
                      id: provider.id,
                      displayName: provider.displayName,
                      roleLabel: provider.roleLabel,
                    }))}
                  />
                ) : (
                  <p className="mt-5 border-t border-slate-200 pt-5 text-slate-700">
                    This service cannot be booked online until its pricing is published.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
