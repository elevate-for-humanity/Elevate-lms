import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { notifyHubBooking } from '@/lib/hub-operator/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Operator booking actions, limited to the transitions the hub machinery
 * itself uses: a pending-payment booking may be confirmed (the same end
 * state payment fulfillment produces) and a pending or confirmed booking
 * may be cancelled. Paid-state is never edited directly; confirming is
 * the operator's manual path for a booking whose payment was taken
 * outside the online checkout, and it is recorded by the status change.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const guarded = await guardOperatorApi(request, { moduleKey: 'hub_operations' });
  if ('error' in guarded) return guarded.error;
  const { kind, id } = await params;
  if (kind !== 'room' && kind !== 'service_appointment')
    return NextResponse.json({ error: 'Unknown booking kind.' }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const action = body?.action === 'confirm' ? 'confirm' : body?.action === 'cancel' ? 'cancel' : '';
  if (!action) return NextResponse.json({ error: 'Choose confirm or cancel.' }, { status: 400 });

  const db = guarded.ctx.db;
  const table = kind === 'room' ? 'hub_room_bookings' : 'hub_service_appointments';
  const { data: existing, error: readError } = await db.from(table).select('*').eq('id', id).maybeSingle();
  if (readError || !existing) return NextResponse.json({ error: 'Booking not found.' }, { status: readError ? 503 : 404 });

  const target = action === 'confirm' ? 'confirmed' : 'cancelled';
  if (existing.status === target) return NextResponse.json({ id, status: target, unchanged: true });
  const allowedFrom = action === 'confirm' ? ['pending_payment'] : ['pending_payment', 'confirmed'];
  if (!allowedFrom.includes(existing.status))
    return NextResponse.json({ error: `A ${existing.status.replace(/_/g, ' ')} booking cannot be ${action === 'confirm' ? 'confirmed' : 'cancelled'}.` }, { status: 409 });

  const { data, error } = await db
    .from(table)
    .update({ status: target, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', existing.status)
    .select('id, status')
    .maybeSingle();
  if (error || !data) return NextResponse.json({ error: 'The booking could not be updated.' }, { status: 503 });

  if (action === 'confirm') {
    let label = 'Prestige Elevation Hub booking';
    let bookerName = '';
    let bookerEmail = '';
    if (kind === 'room') {
      const { data: room } = await db.from('hub_rooms').select('name').eq('id', existing.room_id).maybeSingle();
      label = room?.name ?? label;
      bookerName = existing.booker_name ?? '';
      bookerEmail = existing.booker_email ?? '';
    } else {
      const [{ data: service }, { data: provider }] = await Promise.all([
        db.from('hub_services').select('name').eq('id', existing.service_id).maybeSingle(),
        db.from('hub_providers').select('display_name').eq('id', existing.provider_id).maybeSingle(),
      ]);
      label = service?.name ? `${service.name}${provider?.display_name ? ` with ${provider.display_name}` : ''}` : label;
      bookerName = existing.client_name ?? '';
      bookerEmail = existing.client_email ?? '';
    }
    await notifyHubBooking(db, {
      kind,
      bookingId: id,
      event: 'confirmed',
      bookerName,
      bookerEmail,
      startAt: existing.start_at,
      endAt: existing.end_at,
      label,
      status: 'confirmed',
    });
  }

  return NextResponse.json({ id, status: target });
}
