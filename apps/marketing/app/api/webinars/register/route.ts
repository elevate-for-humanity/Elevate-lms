// Webinar registration (shell audit M3, 2026-12-12).
// Registers for a real upcoming row in public.webinars via the existing
// webinar_registrations table; duplicate email returns the existing row.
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
  const webinarId = clean(body?.webinarId, 60);
  const name = clean(body?.name, 160);
  const email = clean(body?.email, 254).toLowerCase();
  if (!UUID.test(webinarId) || !name || !validEmail(email)) {
    return NextResponse.json({ ok: false, error: 'Your name and a valid email address are required to register.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Webinar registration');
  if (!db) return response;

  const { data: webinar } = await db
    .from('webinars')
    .select('id, title, scheduled_at, status, is_public, registration_url')
    .eq('id', webinarId)
    .maybeSingle();
  if (!webinar || webinar.is_public === false || webinar.status === 'cancelled' || webinar.status === 'completed') {
    return NextResponse.json({ ok: false, error: 'That webinar is not open for registration.' }, { status: 404 });
  }
  if (webinar.scheduled_at && new Date(webinar.scheduled_at).getTime() < Date.now()) {
    return NextResponse.json({ ok: false, error: 'That webinar has already taken place.' }, { status: 422 });
  }

  const { data: registration, error } = await db
    .from('webinar_registrations')
    .upsert({ webinar_id: webinarId, name, email }, { onConflict: 'webinar_id,email' })
    .select('id')
    .single();
  if (error || !registration) {
    logger.error('[webinars/register] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `Your registration could not be saved. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  const when = webinar.scheduled_at
    ? new Date(webinar.scheduled_at).toLocaleString('en-US', {
        weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      })
    : 'Date to be announced';
  await notifyMailbox({
    to: email,
    subject: `You're registered: ${webinar.title}`,
    lines: [
      ['Webinar', webinar.title],
      ['When', when],
      ['Joining details', webinar.registration_url || 'We will email the joining link before the webinar.'],
      ['Name', name],
    ],
  });

  return NextResponse.json({ ok: true, id: registration.id, webinar: webinar.title, when }, { status: 201 });
}
