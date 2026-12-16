// Case-manager hours approve/reject (shell audit M3, 2026-12-12).
// Staff-only; writes the review decision onto the real ojt_hours_log row.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, requireDb, requireStaff } from '@/lib/intake/public-request';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'Invalid hours entry.' }, { status: 400 });

  const { db, response } = await requireDb('Hours review');
  if (!db) return response;
  const { user, response: staffResponse } = await requireStaff(db);
  if (!user) return staffResponse;

  const body = await request.json().catch(() => null);
  const action = clean(body?.action, 20);
  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json({ ok: false, error: 'Choose approve or reject.' }, { status: 400 });
  }

  const { data: entry } = await db
    .from('ojt_hours_log')
    .select('id, approved, review_status, check_out_time')
    .eq('id', id)
    .maybeSingle();
  if (!entry) return NextResponse.json({ ok: false, error: 'That hours entry no longer exists.' }, { status: 404 });
  if (entry.review_status === 'approved' || entry.review_status === 'rejected') {
    return NextResponse.json({ ok: false, error: `That entry was already ${entry.review_status}.` }, { status: 409 });
  }
  if (action === 'approve' && !entry.check_out_time) {
    return NextResponse.json({ ok: false, error: 'That shift has no clock-out yet, so it cannot be approved.' }, { status: 422 });
  }

  const now = new Date().toISOString();
  const { data: updated, error } = await db
    .from('ojt_hours_log')
    .update({
      approved: action === 'approve',
      review_status: action === 'approve' ? 'approved' : 'rejected',
      reviewed_by: user.id,
      reviewed_at: now,
      review_notes: clean(body?.notes, 1000) || null,
    })
    .eq('id', id)
    .select('id, approved, review_status, reviewed_at')
    .single();
  if (error || !updated) {
    logger.error('[case-manager/hours] update failed', { code: error?.code, message: error?.message });
    return NextResponse.json({ ok: false, error: 'The decision could not be saved. Please try again.' }, { status: 503 });
  }
  return NextResponse.json({ ok: true, entry: updated });
}
