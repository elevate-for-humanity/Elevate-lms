// PUBLIC ROUTE: advising request intake (shell audit M1, 2026-12-12).
// Inserts into advising_requests, notifies admissions, success only on save.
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

  const name = clean(body.name, 160);
  const email = clean(body.email, 254).toLowerCase();
  const phone = clean(body.phone, 50);
  const programInterest = clean(body.programInterest ?? body.program_interest, 160);
  const questions = clean(body.questions ?? body.message, 4000);
  const contactMethods = Array.isArray(body.contactMethod)
    ? body.contactMethod.map((v: unknown) => clean(v, 40)).filter(Boolean).slice(0, 5)
    : [clean(body.contactMethod, 40)].filter(Boolean);

  // Fold union (2026-12-16): main's route allowed a phone-only request;
  // keep that, with the lane's advising_requests persistence + notify.
  if (!name || (!phone && !validEmail(email)) || (email && !validEmail(email))) {
    return NextResponse.json({ ok: false, error: 'Your name and a phone number or valid email address are required.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Advising requests');
  if (!db) return response;

  const { data: row, error } = await db
    .from('advising_requests')
    .insert({
      name,
      email: email || null,
      phone: phone || null,
      program_interest: programInterest || null,
      contact_methods: contactMethods,
      questions: questions || null,
      status: 'new',
      source: 'marketing-advising',
    })
    .select('id')
    .single();

  if (error || !row) {
    logger.error('[advising-request] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `Your request could not be saved. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  const notified = await notifyMailbox({
    to: `admissions@${PLATFORM_DEFAULTS.canonicalDomain}`,
    subject: `New advising request from ${name}`,
    replyTo: email || undefined,
    lines: [
      ['Name', name],
      ['Email', email],
      ['Phone', phone],
      ['Program interest', programInterest],
      ['Preferred contact', contactMethods.join(', ')],
      ['Questions', questions],
    ],
  });
  await db.from('advising_requests').update({ notification_status: notified ? 'sent' : 'failed' }).eq('id', row.id);

  return NextResponse.json({ ok: true, id: row.id, notified }, { status: 201 });
}
