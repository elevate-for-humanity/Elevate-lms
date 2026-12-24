import { NextRequest, NextResponse } from 'next/server';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import {
  etDateString,
  etWallToUtc,
  generateServiceSlots,
  hasConflict,
  quoteRoomCents,
  timeToMinutes,
} from '@/lib/prestige-elevation/availability';
import {
  getHubDb,
  loadHubProviders,
  loadHubRoom,
  loadHubServices,
  loadProviderAppointments,
  loadRoomBookings,
} from '@/lib/prestige-elevation/hub';
import { notifyHubBooking } from '@/lib/hub-operator/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Start a Prestige Elevation Hub booking.
 *
 * kind=room: a coworking room for a chosen start/end.
 * kind=service: a client appointment with a student/provider for one of
 * the slots that provider actually offers.
 *
 * Prices are always recomputed here from configuration — never taken
 * from the request. Payment is one full PayPal payment through the
 * canonical full-payment seam; the booking confirms when the billing
 * fulfillment dispatcher processes the paid invoice. A service the
 * owner configured at $0 confirms immediately (nothing to collect).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  const kind = body?.kind === 'service' ? 'service' : body?.kind === 'room' ? 'room' : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const checkoutAttemptId = typeof body?.checkoutAttemptId === 'string' ? body.checkoutAttemptId : '';
  if (!kind || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9a-f-]{36}$/i.test(checkoutAttemptId))
    return NextResponse.json(
      { error: 'Enter your name, a valid email, and a checkout attempt.' },
      { status: 400 },
    );

  const referenceId = `prestige-elevation:${checkoutAttemptId}`;
  const now = new Date();
  try {
    const db = await getHubDb();

    let table: 'hub_room_bookings' | 'hub_service_appointments';
    let row: Record<string, unknown>;
    let totalCents: number;
    let lineName: string;
    let fulfillmentType: 'prestige_room_booking' | 'prestige_service_appointment';
    let fulfillmentKind: 'room' | 'service_appointment';
    let cancelPath: string;
    let bookingLabel: string;

    if (kind === 'room') {
      const roomId = typeof body?.roomId === 'string' ? body.roomId : '';
      const dateEt = typeof body?.dateEt === 'string' ? body.dateEt : '';
      const startTime = typeof body?.startTime === 'string' ? body.startTime : '';
      const endTime = typeof body?.endTime === 'string' ? body.endTime : '';
      const room = roomId ? await loadHubRoom(db, roomId) : null;
      if (!room) return NextResponse.json({ error: 'Choose a room.' }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEt) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime))
        return NextResponse.json({ error: 'Choose a valid date and times.' }, { status: 400 });
      const start = etWallToUtc(dateEt, timeToMinutes(startTime));
      const end = etWallToUtc(dateEt, timeToMinutes(endTime));
      const startAt = start.toISOString();
      const endAt = end.toISOString();
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start)
        return NextResponse.json({ error: 'Choose a valid start and end time.' }, { status: 400 });
      if (start.getTime() <= now.getTime())
        return NextResponse.json({ error: 'Choose a time in the future.' }, { status: 400 });
      const quote = quoteRoomCents({
        hourlyRateCents: room.hourlyRateCents,
        dailyRateCents: room.dailyRateCents,
        startAt,
        endAt,
      });
      if (quote == null)
        return NextResponse.json(
          { error: 'This room does not have pricing published yet, so it cannot be booked online.' },
          { status: 400 },
        );
      const existing = await loadRoomBookings(
        db,
        room.id,
        new Date(start.getTime() - 24 * 3_600_000).toISOString(),
        new Date(end.getTime() + 24 * 3_600_000).toISOString(),
      );
      if (hasConflict(startAt, endAt, existing, now))
        return NextResponse.json(
          { error: 'That time is already booked for this room. Choose another time.' },
          { status: 409 },
        );
      table = 'hub_room_bookings';
      row = {
        room_id: room.id,
        booker_name: name,
        booker_email: email,
        booker_phone: phone || null,
        start_at: startAt,
        end_at: endAt,
        status: 'pending_payment',
        total_cents: quote,
        payment_reference: referenceId,
      };
      totalCents = quote;
      bookingLabel = room.name;
      lineName = `${room.name} — Prestige Elevation Hub room booking`;
      fulfillmentType = 'prestige_room_booking';
      fulfillmentKind = 'room';
      cancelPath = '/prestige-elevation/rooms';
    } else {
      const serviceId = typeof body?.serviceId === 'string' ? body.serviceId : '';
      const providerId = typeof body?.providerId === 'string' ? body.providerId : '';
      const startAt = typeof body?.startAt === 'string' ? body.startAt : '';
      const [services, providers] = await Promise.all([loadHubServices(db), loadHubProviders(db)]);
      const service = services.find((candidate) => candidate.id === serviceId);
      const provider = providers.find((candidate) => candidate.id === providerId);
      if (!service || !provider || !provider.serviceIds.includes(serviceId))
        return NextResponse.json(
          { error: 'Choose a service and a provider who offers it.' },
          { status: 400 },
        );
      if (service.priceCents == null)
        return NextResponse.json(
          { error: 'This service does not have pricing published yet, so it cannot be booked online.' },
          { status: 400 },
        );
      const start = new Date(startAt);
      if (!Number.isFinite(start.getTime()) || start.getTime() <= now.getTime())
        return NextResponse.json({ error: 'Choose a time in the future.' }, { status: 400 });
      const dateEt = etDateString(start);
      const existing = await loadProviderAppointments(
        db,
        provider.id,
        etWallToUtc(dateEt, 0).toISOString(),
        etWallToUtc(dateEt, 24 * 60).toISOString(),
      );
      const slot = generateServiceSlots({
        dateEt,
        windows: provider.windows,
        durationMinutes: service.durationMinutes,
        existing,
        now,
      }).find((candidate) => candidate.startAt === start.toISOString());
      if (!slot)
        return NextResponse.json(
          { error: 'That time is no longer available. Choose another time.' },
          { status: 409 },
        );
      table = 'hub_service_appointments';
      row = {
        service_id: service.id,
        provider_id: provider.id,
        client_name: name,
        client_email: email,
        client_phone: phone || null,
        start_at: slot.startAt,
        end_at: slot.endAt,
        status: 'pending_payment',
        total_cents: service.priceCents,
        payment_reference: referenceId,
      };
      totalCents = service.priceCents;
      bookingLabel = `${service.name} with ${provider.displayName}`;
      lineName = `${service.name} with ${provider.displayName} — Prestige Elevation Hub`;
      fulfillmentType = 'prestige_service_appointment';
      fulfillmentKind = 'service_appointment';
      cancelPath = '/prestige-elevation/services';
    }

    if (totalCents === 0) {
      // Configured free by the owner: nothing to collect, so the booking
      // confirms immediately without a payment session.
      const inserted = await db
        .from(table)
        .insert({ ...row, status: 'confirmed', payment_reference: null })
        .select('id')
        .single();
      if (inserted.error || !inserted.data)
        return NextResponse.json({ error: 'The booking could not be saved.' }, { status: 503 });
      await notifyHubBooking(db, {
        kind: fulfillmentKind,
        bookingId: inserted.data.id,
        event: 'confirmed',
        bookerName: name,
        bookerEmail: email,
        startAt: String((row as any).start_at),
        endAt: String((row as any).end_at),
        label: bookingLabel,
        status: 'confirmed',
      });
      return NextResponse.json({ confirmed: true, bookingId: inserted.data.id, kind: fulfillmentKind });
    }

    const inserted = await db.from(table).insert(row).select('id').single();
    if (inserted.error || !inserted.data)
      return NextResponse.json(
        { error: 'That time was just taken. Choose another time.' },
        { status: 409 },
      );
    const bookingId = inserted.data.id as string;
    await notifyHubBooking(db, {
      kind: fulfillmentKind,
      bookingId,
      event: 'created',
      bookerName: name,
      bookerEmail: email,
      startAt: String((row as any).start_at),
      endAt: String((row as any).end_at),
      label: bookingLabel,
      status: 'pending_payment',
    });

    const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
    try {
      const payment = await createFullPaymentOrder({
        db,
        surface: 'prestige_elevation',
        referenceId,
        checkoutAttemptId,
        customerExternalKey: `prestige-elevation:${email}`,
        customerEmail: email,
        fulfillmentType,
        fulfillmentPayload: {
          booking_id: bookingId,
          booking_kind: fulfillmentKind,
          buyer_email: email,
        },
        description: lineName,
        lines: [{ name: lineName, quantity: 1, unitAmountCents: totalCents }],
        returnUrl: `${publicOrigin}/prestige-elevation/confirmation?reference=${encodeURIComponent(referenceId)}`,
        cancelUrl: `${publicOrigin}${cancelPath}?payment=cancelled`,
        idempotencyKey: `prestige-elevation-full-payment:${referenceId}`,
      });
      return NextResponse.json({
        checkoutUrl: payment.checkoutUrl,
        providerSessionId: payment.providerSessionId,
        provider: 'paypal',
        amountCents: payment.totalCents,
        bookingId,
      });
    } catch {
      await db
        .from(table)
        .update({ status: 'payment_failed', updated_at: new Date().toISOString() })
        .eq('id', bookingId);
      return NextResponse.json(
        { error: 'Checkout could not be started. Please try again.' },
        { status: 503 },
      );
    }
  } catch {
    return NextResponse.json({ error: 'Booking is unavailable right now.' }, { status: 503 });
  }
}
