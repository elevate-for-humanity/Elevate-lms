import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { HUB, getHubDb, loadHubRooms } from '@/lib/prestige-elevation/hub';
import { formatMoney } from '../format';
import RoomBookingWidget from '../RoomBookingWidget';

export const metadata: Metadata = {
  title: 'Book a Room | Prestige Elevation Hub',
  description:
    'Book coworking rooms at the Prestige Elevation Coworking Space, 120 East Market Street, Suite 560, Indianapolis. Pricing is shown before you book.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/prestige-elevation/rooms',
  },
};

export const dynamic = 'force-dynamic';

export default async function HubRoomsPage() {
  let rooms: Awaited<ReturnType<typeof loadHubRooms>> = [];
  let unavailable = false;
  try {
    const db = await getHubDb();
    rooms = await loadHubRooms(db);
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
      <h1 className="mt-2 text-4xl font-black text-slate-950">Book a Room</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-700">
        Coworking rooms at {HUB.addressLines[0]}, {HUB.addressLines[1]}. Choose a room, a date, and
        your hours — the total is shown before you pay.
      </p>

      {unavailable ? (
        <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
          Room booking is unavailable right now. Please try again shortly.
        </p>
      ) : rooms.length === 0 ? (
        <p className="mt-10 border border-slate-200 px-5 py-4 text-slate-700">
          No rooms are published for booking yet. Rooms will appear here as they are added. For
          help in the meantime,{' '}
          <Link className="font-semibold text-slate-950 underline" href="/contact">
            contact our team
          </Link>
          .
        </p>
      ) : (
        <div className="mt-10 space-y-8">
          {rooms.map((room) => {
            const priced =
              (room.hourlyRateCents != null && room.hourlyRateCents > 0) ||
              (room.dailyRateCents != null && room.dailyRateCents > 0);
            return (
              <article key={room.id} className="border border-slate-200 px-6 py-6">
                <div className="flex flex-col gap-6 md:flex-row">
                  {room.photoUrl && (
                    <Image
                      src={room.photoUrl}
                      alt={room.name}
                      width={400}
                      height={260}
                      className="h-52 w-full object-cover md:w-72"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className="text-2xl font-bold text-slate-950">{room.name}</h2>
                    {room.description && <p className="mt-2 text-slate-700">{room.description}</p>}
                    <dl className="mt-3 space-y-1 text-slate-700">
                      {room.capacity != null && (
                        <div>
                          <dt className="inline font-semibold">Seats: </dt>
                          <dd className="inline">{room.capacity}</dd>
                        </div>
                      )}
                      {room.amenities.length > 0 && (
                        <div>
                          <dt className="inline font-semibold">Amenities: </dt>
                          <dd className="inline">{room.amenities.join(', ')}</dd>
                        </div>
                      )}
                      <div>
                        <dt className="inline font-semibold">Rate: </dt>
                        <dd className="inline">
                          {priced ? (
                            <>
                              {room.hourlyRateCents != null && room.hourlyRateCents > 0
                                ? `${formatMoney(room.hourlyRateCents)} per hour`
                                : null}
                              {room.hourlyRateCents != null &&
                              room.hourlyRateCents > 0 &&
                              room.dailyRateCents != null &&
                              room.dailyRateCents > 0
                                ? ' · '
                                : null}
                              {room.dailyRateCents != null && room.dailyRateCents > 0
                                ? `${formatMoney(room.dailyRateCents)} per day`
                                : null}
                            </>
                          ) : (
                            'Pricing has not been published for this room yet.'
                          )}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
                {priced ? (
                  <RoomBookingWidget
                    roomId={room.id}
                    hourlyRateCents={room.hourlyRateCents}
                    dailyRateCents={room.dailyRateCents}
                  />
                ) : (
                  <p className="mt-5 border-t border-slate-200 pt-5 text-slate-700">
                    This room cannot be booked online until its pricing is published.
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
