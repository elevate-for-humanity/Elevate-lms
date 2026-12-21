// Event registration (shell audit M3, 2026-12-12).
// Registers for a real, active, upcoming row in public.events; duplicate
// email for the same event returns the existing registration.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, validEmail, requireDb, notifyMailbox } from '@/lib/intake/public-request';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'contact');
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const eventId = clean(body?.eventId, 60);
  const name = clean(body?.name, 160);
  const email = clean(body?.email, 254).toLowerCase();
  const phone = clean(body?.phone, 50);
  if (!UUID.test(eventId) || !name || !validEmail(email)) {
    return NextResponse.json({ ok: false, error: 'Your name and a valid email address are required to register.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Event registration');
  if (!db) return response;

  const { data: event } = await db
    .from('events')
    .select('id, title, start_date, location, is_virtual, virtual_link, is_active, max_attendees')
    .eq('id', eventId)
    .maybeSingle();
  if (!event || !event.is_active) {
    return NextResponse.json({ ok: false, error: 'That event is not open for registration.' }, { status: 404 });
  }
  if (new Date(event.start_date).getTime() < Date.now()) {
    return NextResponse.json({ ok: false, error: 'That event has already taken place.' }, { status: 422 });
  }

  if (event.max_attendees) {
    const { count } = await db
      .from('event_registrations')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('status', 'registered');
    if ((count ?? 0) >= event.max_attendees) {
      return NextResponse.json({ ok: false, error: 'That event is full. Please contact us to join the waitlist.' }, { status: 409 });
    }
  }

  const { data: registration, error } = await db
    .from('event_registrations')
    .upsert(
      { event_id: eventId, name, email, phone: phone || null, status: 'registered', source: 'marketing-events' },
      { onConflict: 'event_id,email' },
    )
    .select('id, status')
    .single();
  if (error || !registration) {
    logger.error('[events/register] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `Your registration could not be saved. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  const when = new Date(event.start_date).toLocaleString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  await notifyMailbox({
    to: email,
    subject: `You're registered: ${event.title}`,
    lines: [
      ['Event', event.title],
      ['When', when],
      ['Where', event.is_virtual ? (event.virtual_link || 'Virtual — joining details will be emailed before the event.') : (event.location || '')],
      ['Name', name],
    ],
  });

  return NextResponse.json({ ok: true, id: registration.id, event: event.title, when }, { status: 201 });
}
