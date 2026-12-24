import 'server-only';

import { notifyHubBooking } from '@/lib/hub-operator/notifications';

/**
 * Advance a Prestige Elevation Hub booking after its full payment is
 * verified. Called from the canonical billing fulfillment dispatcher
 * (lib/billing/fulfillment.ts) for the prestige_room_booking and
 * prestige_service_appointment fulfillment types. Idempotent: a booking
 * that is already confirmed confirms again without changing anything,
 * and the operator notification fires only on the first confirmation.
 */
export async function confirmHubBooking(
  db: any,
  payload: Record<string, unknown> | null | undefined,
): Promise<void> {
  const bookingId = typeof payload?.booking_id === 'string' ? payload.booking_id : '';
  const kind = typeof payload?.booking_kind === 'string' ? payload.booking_kind : '';
  if (!bookingId || (kind !== 'room' && kind !== 'service_appointment'))
    throw new Error('Hub booking fulfillment payload is incomplete.');
  const table = kind === 'room' ? 'hub_room_bookings' : 'hub_service_appointments';

  const { data: before } = await db
    .from(table)
    .select('status')
    .eq('id', bookingId)
    .maybeSingle();

  const { data, error } = await db
    .from(table)
    .update({ status: 'confirmed', updated_at: new Date().toISOString() })
    .eq('id', bookingId)
    .in('status', ['pending_payment', 'confirmed'])
    .select('*')
    .maybeSingle();
  if (error || !data)
    throw new Error(error?.message || 'Hub booking could not be confirmed after payment.');

  if (before?.status === 'pending_payment') {
    try {
      let label = 'Prestige Elevation Hub booking';
      let bookerName = '';
      let bookerEmail = '';
      if (kind === 'room') {
        const { data: room } = await db.from('hub_rooms').select('name').eq('id', data.room_id).maybeSingle();
        label = room?.name ?? label;
        bookerName = data.booker_name ?? '';
        bookerEmail = data.booker_email ?? '';
      } else {
        const [{ data: service }, { data: provider }] = await Promise.all([
          db.from('hub_services').select('name').eq('id', data.service_id).maybeSingle(),
          db.from('hub_providers').select('display_name').eq('id', data.provider_id).maybeSingle(),
        ]);
        label = service?.name
          ? `${service.name}${provider?.display_name ? ` with ${provider.display_name}` : ''}`
          : label;
        bookerName = data.client_name ?? '';
        bookerEmail = data.client_email ?? '';
      }
      await notifyHubBooking(db, {
        kind: kind === 'room' ? 'room' : 'service_appointment',
        bookingId,
        event: 'confirmed',
        bookerName,
        bookerEmail,
        startAt: data.start_at,
        endAt: data.end_at,
        label,
        status: 'confirmed',
      });
    } catch {
      // Notifications are best-effort; payment fulfillment must not fail.
    }
  }
}
