/**
 * Supabase Webhook Handler - Admin
 * Verifies webhook signature and records events in platform_events.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

function verifySignature(body: string, signature: string, secret: string): boolean {
  const normalized = signature.trim().replace(/^sha256=/i, '');
  const supplied = Buffer.from(normalized, 'utf8');
  const candidates = [
    createHmac('sha256', secret).update(body).digest('hex'),
    createHmac('sha256', secret).update(body).digest('base64'),
  ];
  return candidates.some((candidate) => {
    const expected = Buffer.from(candidate, 'utf8');
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
}

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get('x-supabase-signature');
  const secret = process.env.SUPABASE_WEBHOOK_SECRET;

  if (!secret || !signature) {
    return NextResponse.json({ error: 'Invalid webhook' }, { status: 401 });
  }
  if (!verifySignature(body, signature, secret)) {
    return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  let event: Record<string, unknown>;
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }
    event = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const type = typeof event.type === 'string' ? event.type.toUpperCase() : '';
  const table = typeof event.table === 'string' ? event.table : '';
  if (!['INSERT', 'UPDATE', 'DELETE'].includes(type) || !table) {
    return NextResponse.json({ error: 'Unsupported webhook event' }, { status: 400 });
  }

  const db = await getAdminClient();
  if (!db) {
    return NextResponse.json({ error: 'Webhook storage is unavailable' }, { status: 503 });
  }

  const record = event.record && typeof event.record === 'object'
    ? (event.record as Record<string, unknown>)
    : null;
  const oldRecord = event.old_record && typeof event.old_record === 'object'
    ? (event.old_record as Record<string, unknown>)
    : null;
  const subjectId = record?.id ?? oldRecord?.id ?? null;
  const schema = typeof event.schema === 'string' ? event.schema : 'public';

  const { error } = await db.from('platform_events').insert({
    event_type: `supabase.${type.toLowerCase()}`,
    category: 'system',
    severity: 'info',
    actor_type: 'system',
    subject_id: subjectId != null ? String(subjectId) : null,
    subject_type: table,
    payload: event,
    message: `Supabase ${type} on ${schema}.${table}`,
  });

  if (error) {
    return NextResponse.json({ error: 'Webhook event could not be recorded' }, { status: 503 });
  }

  return NextResponse.json({ received: true, recorded: true, service: 'admin' });
}
