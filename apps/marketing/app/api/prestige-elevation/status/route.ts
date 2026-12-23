import { NextRequest, NextResponse } from 'next/server';
import { getHubDb } from '@/lib/prestige-elevation/hub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Booking status for the confirmation page, keyed by the payment
 * reference (the same capability the shared PayPal return page uses).
 * Returns the booking's own state and schedule — never contact details.
 */
export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get('reference') ?? '';
  const bookingId = request.nextUrl.searchParams.get('booking') ?? '';
  if (!reference.startsWith('prestige-elevation:') && !/^[0-9a-f-]{36}$/i.test(bookingId))
    return NextResponse.json({ error: 'Unknown booking reference.' }, { status: 400 });
  const column = reference ? 'payment_reference' : 'id';
  const value = reference || bookingId;
  try {
    const db = await getHubDb();
    const [roomBooking, appointment] = await Promise.all([
      db
        .from('hub_room_bookings')
        .select('id, status, start_at, end_at, room_id')
        .eq(column, value)
        .maybeSingle(),
      db
        .from('hub_service_appointments')
        .select('id, status, start_at, end_at, service_id, provider_id')
        .eq(column, value)
        .maybeSingle(),
    ]);
    const booking = roomBooking.data ?? appointment.data;
    if (!booking) return NextResponse.json({ status: 'not_found' });
    let label = 'Prestige Elevation Hub booking';
    if (roomBooking.data) {
      const room = await db
        .from('hub_rooms')
        .select('name')
        .eq('id', roomBooking.data.room_id)
        .maybeSingle();
      if (room.data?.name) label = `${room.data.name} — room booking`;
    } else if (appointment.data) {
      const [service, provider] = await Promise.all([
        db.from('hub_services').select('name').eq('id', appointment.data.service_id).maybeSingle(),
        db.from('hub_providers').select('display_name').eq('id', appointment.data.provider_id).maybeSingle(),
      ]);
      if (service.data?.name)
        label = `${service.data.name}${provider.data?.display_name ? ` with ${provider.data.display_name}` : ''}`;
    }
    return NextResponse.json({
      status: booking.status,
      label,
      startAt: booking.start_at,
      endAt: booking.end_at,
    });
  } catch {
    return NextResponse.json({ error: 'Status is unavailable right now.' }, { status: 503 });
  }
}
