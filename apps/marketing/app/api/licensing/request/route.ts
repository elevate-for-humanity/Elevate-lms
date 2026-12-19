// PUBLIC ROUTE: platform licensing request intake (shell audit M1).
// Inserts into licensing_requests, notifies info@, success only on save.
// The page previously showed "Request Received" even when the fetch failed.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, validEmail, requireDb, notifyMailbox } from '@/lib/intake/public-request';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'contact');
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });

  const organization = clean(body.organization, 200);
  const name = clean(body.name, 160);
  const email = clean(body.email, 254).toLowerCase();
  const phone = clean(body.phone, 50);
  const type = clean(body.type, 120);
  const students = clean(body.students, 60);
  const timeline = clean(body.timeline, 120);
  const details = clean(body.details, 4000);

  if (!organization || !name || !validEmail(email)) {
    return NextResponse.json(
      { ok: false, error: 'Organization, your name, and a valid email address are required.' },
      { status: 400 },
    );
  }

  const { db, response } = await requireDb('Licensing requests');
  if (!db) return response;

  const { data: row, error } = await db
    .from('licensing_requests')
    .insert({
      organization,
      contact_name: name,
      email,
      phone: phone || null,
      request_type: type || null,
      student_volume: students || null,
      timeline: timeline || null,
      details: details || null,
      status: 'new',
      source: 'marketing-licensing-request',
    })
    .select('id')
    .single();

  if (error || !row) {
    logger.error('[licensing/request] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `Your request could not be saved. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  const notified = await notifyMailbox({
    to: `info@${PLATFORM_DEFAULTS.canonicalDomain}`,
    subject: `Platform licensing request — ${organization}`,
    replyTo: email,
    lines: [
      ['Organization', organization],
      ['Contact', name],
      ['Email', email],
      ['Phone', phone],
      ['Type', type],
      ['Students', students],
      ['Timeline', timeline],
      ['Details', details],
    ],
  });
  await db.from('licensing_requests').update({ notification_status: notified ? 'sent' : 'failed' }).eq('id', row.id);

  return NextResponse.json({ ok: true, id: row.id, notified }, { status: 201 });
}
