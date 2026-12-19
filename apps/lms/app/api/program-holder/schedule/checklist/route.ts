// pre-auth-registry: exempt - requireProgramHolder and holder filters authorize every operation.
import { NextResponse } from 'next/server';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import {
  isWeekStart,
  setChecklistItem,
  weekStartFor,
} from '@/lib/program-holder/instructor-schedule';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder' || !ctx.holderId) {
    return NextResponse.json(
      { error: 'Program Holder session required.' },
      { status: 403 },
    );
  }
  const body = await request.json().catch(() => ({}));
  const itemKey = String(body.itemKey || '');
  const done = body.done === true;
  const weekStart =
    body.weekStart === undefined || body.weekStart === null || body.weekStart === ''
      ? weekStartFor(new Date())
      : String(body.weekStart);
  if (!isWeekStart(weekStart)) {
    return NextResponse.json(
      { error: 'weekStart must be a Monday in YYYY-MM-DD form.' },
      { status: 400 },
    );
  }
  try {
    // Always the signed-in holder's own checklist — the body never
    // carries a holder id, so one holder cannot check off another's week.
    const checklist = await setChecklistItem(
      ctx.db,
      ctx.holderId,
      ctx.user.id,
      weekStart,
      itemKey,
      done,
      typeof body.note === 'string' ? body.note : null,
    );
    return NextResponse.json({ checklist });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'INSTRUCTOR_CHECKLIST_ITEM_UNKNOWN') {
      return NextResponse.json({ error: 'Unknown checklist item.' }, { status: 400 });
    }
    return NextResponse.json(
      { error: 'Unable to update the weekly checklist.' },
      { status: 500 },
    );
  }
}
