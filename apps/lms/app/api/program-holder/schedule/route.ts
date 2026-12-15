// pre-auth-registry: exempt - requireProgramHolder and holder filters authorize every operation.
import { NextResponse } from 'next/server';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import {
  canAccessSchedule,
  getInstructorSchedule,
  getWeeklyChecklist,
  isWeekStart,
  listWeeklyChecklistSummaries,
  upsertInstructorSchedule,
  validateScheduleInput,
  weekStartFor,
} from '@/lib/program-holder/instructor-schedule';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveWeek(request: Request): string | null {
  const raw = new URL(request.url).searchParams.get('week');
  if (raw === null) return weekStartFor(new Date());
  return isWeekStart(raw) ? raw : null;
}

export async function GET(request: Request) {
  const ctx = await requireProgramHolder({ allowPendingApproval: true });
  const url = new URL(request.url);

  // Platform-admin oversight: completion state for every holder, one week.
  if (ctx.isPlatformAdmin && url.searchParams.get('summary') === '1') {
    const weekStart = resolveWeek(request);
    if (!weekStart) {
      return NextResponse.json(
        { error: 'week must be a Monday in YYYY-MM-DD form.' },
        { status: 400 },
      );
    }
    try {
      const summaries = await listWeeklyChecklistSummaries(ctx.db, weekStart);
      return NextResponse.json({ weekStart, summaries });
    } catch {
      return NextResponse.json(
        { error: 'Weekly checklist summaries are unavailable.' },
        { status: 500 },
      );
    }
  }

  const targetHolderId =
    ctx.mode === 'admin' ? url.searchParams.get('holderId') : ctx.holderId;
  if (!targetHolderId) {
    return NextResponse.json(
      { error: 'A program holder is required.' },
      { status: ctx.mode === 'admin' ? 400 : 403 },
    );
  }
  if (
    !canAccessSchedule(
      { holderId: ctx.holderId, isPlatformAdmin: ctx.isPlatformAdmin },
      targetHolderId,
    )
  ) {
    return NextResponse.json(
      { error: 'That schedule belongs to another program holder.' },
      { status: 403 },
    );
  }
  const weekStart = resolveWeek(request);
  if (!weekStart) {
    return NextResponse.json(
      { error: 'week must be a Monday in YYYY-MM-DD form.' },
      { status: 400 },
    );
  }
  try {
    const [schedule, checklist] = await Promise.all([
      getInstructorSchedule(ctx.db, targetHolderId),
      getWeeklyChecklist(ctx.db, targetHolderId, weekStart),
    ]);
    return NextResponse.json({
      readOnly: ctx.mode !== 'holder',
      holderId: targetHolderId,
      schedule,
      checklist,
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to load the weekly schedule and checklist.' },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder' || !ctx.holderId) {
    return NextResponse.json(
      { error: 'Program Holder session required.' },
      { status: 403 },
    );
  }
  const body = await request.json().catch(() => ({}));
  const validation = validateScheduleInput(body);
  if (!validation.ok) {
    // The repo tsconfig runs with strictNullChecks off, which disables
    // discriminated-union narrowing here; read the error via the
    // failure shape explicitly.
    const failure = validation as { ok: false; error: string };
    return NextResponse.json({ error: failure.error }, { status: 400 });
  }
  try {
    // The row is always keyed by the signed-in holder's own id; a
    // client-supplied holder id is never read.
    const schedule = await upsertInstructorSchedule(
      ctx.db,
      ctx.holderId,
      ctx.user.id,
      validation.value,
    );
    const checklist = await getWeeklyChecklist(ctx.db, ctx.holderId, weekStartFor(new Date()));
    return NextResponse.json({ schedule, checklist });
  } catch {
    return NextResponse.json(
      { error: 'Unable to save the weekly schedule.' },
      { status: 500 },
    );
  }
}
