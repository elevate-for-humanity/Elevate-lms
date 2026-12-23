import 'server-only';

/**
 * Advance a Prestige Elevation Hub booking after its full payment is
 * verified. Called from the canonical billing fulfillment dispatcher
 * (lib/billing/fulfillment.ts) for the prestige_room_booking and
 * prestige_service_appointment fulfillment types. Idempotent: a booking
 * that is already confirmed confirms again without changing anything.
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
  const { data, error } = await db
    .from(table)
    .update({ status: 'confirmed', updated_at: new Date().toISOString() })
    .eq('id', bookingId)
    .in('status', ['pending_payment', 'confirmed'])
    .select('id, status')
    .maybeSingle();
  if (error || !data)
    throw new Error(error?.message || 'Hub booking could not be confirmed after payment.');
}
