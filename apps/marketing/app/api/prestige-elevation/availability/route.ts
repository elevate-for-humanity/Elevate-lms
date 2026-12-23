import { NextRequest, NextResponse } from 'next/server';
import {
  etWallToUtc,
  generateServiceSlots,
  isBlockingBooking,
} from '@/lib/prestige-elevation/availability';
import {
  getHubDb,
  loadHubProviders,
  loadHubServices,
  loadProviderAppointments,
  loadRoomBookings,
} from '@/lib/prestige-elevation/hub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public availability for the Prestige Elevation Hub.
 * Rooms: returns the day's booked intervals (no booker details).
 * Services: returns the offered start times for a provider + service.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const kind = params.get('kind') ?? '';
  const dateEt = params.get('date') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEt))
    return NextResponse.json({ error: 'Choose a valid date.' }, { status: 400 });
  const dayStart = etWallToUtc(dateEt, 0);
  const dayEnd = etWallToUtc(dateEt, 24 * 60);
  const now = new Date();
  try {
    const db = await getHubDb();
    if (kind === 'room') {
      const roomId = params.get('roomId') ?? '';
      if (!roomId) return NextResponse.json({ error: 'Choose a room.' }, { status: 400 });
      const bookings = await loadRoomBookings(db, roomId, dayStart.toISOString(), dayEnd.toISOString());
      return NextResponse.json({
        booked: bookings
          .filter((booking) => isBlockingBooking(booking, now))
          .map((booking) => ({ startAt: booking.startAt, endAt: booking.endAt })),
      });
    }
    if (kind === 'service') {
      const providerId = params.get('providerId') ?? '';
      const serviceId = params.get('serviceId') ?? '';
      if (!providerId || !serviceId)
        return NextResponse.json({ error: 'Choose a service and a provider.' }, { status: 400 });
      const [services, providers] = await Promise.all([loadHubServices(db), loadHubProviders(db)]);
      const service = services.find((candidate) => candidate.id === serviceId);
      const provider = providers.find((candidate) => candidate.id === providerId);
      if (!service || !provider || !provider.serviceIds.includes(serviceId))
        return NextResponse.json({ slots: [] });
      const existing = await loadProviderAppointments(
        db,
        providerId,
        dayStart.toISOString(),
        dayEnd.toISOString(),
      );
      const slots = generateServiceSlots({
        dateEt,
        windows: provider.windows,
        durationMinutes: service.durationMinutes,
        existing,
        now,
      });
      return NextResponse.json({ slots });
    }
    return NextResponse.json({ error: 'Unknown booking kind.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Availability is unavailable right now.' }, { status: 503 });
  }
}
