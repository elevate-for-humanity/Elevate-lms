// pre-auth-registry: exempt - requireProgramHolder establishes the authenticated
// holder; the enrollment is verified against the holder's roster before any write.
import { NextResponse } from 'next/server';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';

export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[a-f0-9-]{36}$/i;
const MAX_LESSONS_PER_WEEK = 500;

/**
 * Verify the enrollment belongs to this holder before a pace target is
 * written or cleared. Mirrors the ownership check in
 * student-progress-reports: the enrollment row itself must carry this
 * holder's id — a target can never be set on another holder's student.
 */
async function verifyRosterEnrollment(ctx: any, enrollmentId: string) {
  const { data, error } = await ctx.db
    .from('program_enrollments')
    .select('id,program_id')
    .eq('id', enrollmentId)
    .eq('program_holder_id', ctx.holderId)
    .maybeSingle();
  if (error) return { student: null, failed: true };
  return { student: data, failed: false };
}

export async function POST(request: Request) {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder') {
    return NextResponse.json({ error: 'Program Holder session required.' }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const enrollmentId = String(body?.enrollmentId || '');
  if (!UUID_PATTERN.test(enrollmentId)) {
    return NextResponse.json({ error: 'Choose a student on your roster.' }, { status: 400 });
  }

  const { student, failed } = await verifyRosterEnrollment(ctx, enrollmentId);
  if (failed) {
    return NextResponse.json({ error: 'Unable to verify student enrollment.' }, { status: 500 });
  }
  if (!student) {
    return NextResponse.json(
      { error: 'Student is not enrolled with this Program Holder.' },
      { status: 403 },
    );
  }

  // lessonsPerWeek: null clears the holder target, restoring the system
  // default (published lessons / 8 weeks, computed — never stored).
  if (body?.lessonsPerWeek === null) {
    const { error } = await ctx.db
      .from('holder_student_pace_targets')
      .delete()
      .eq('program_holder_id', ctx.holderId)
      .eq('enrollment_id', enrollmentId);
    return error
      ? NextResponse.json({ error: 'Unable to clear the pace target.' }, { status: 500 })
      : NextResponse.json({ ok: true, lessonsPerWeek: null });
  }

  const lessonsPerWeek = Number(body?.lessonsPerWeek);
  if (
    !Number.isInteger(lessonsPerWeek) ||
    lessonsPerWeek <= 0 ||
    lessonsPerWeek > MAX_LESSONS_PER_WEEK
  ) {
    return NextResponse.json(
      { error: `Lessons per week must be a whole number between 1 and ${MAX_LESSONS_PER_WEEK}.` },
      { status: 400 },
    );
  }

  const { error } = await ctx.db.from('holder_student_pace_targets').upsert(
    {
      program_holder_id: ctx.holderId,
      enrollment_id: enrollmentId,
      lessons_per_week: lessonsPerWeek,
      set_by: ctx.user.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'program_holder_id,enrollment_id' },
  );
  return error
    ? NextResponse.json({ error: 'Unable to save the pace target.' }, { status: 500 })
    : NextResponse.json({ ok: true, lessonsPerWeek }, { status: 200 });
}

export async function DELETE(request: Request) {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder') {
    return NextResponse.json({ error: 'Program Holder session required.' }, { status: 403 });
  }
  const enrollmentId = String(new URL(request.url).searchParams.get('enrollmentId') || '');
  if (!UUID_PATTERN.test(enrollmentId)) {
    return NextResponse.json({ error: 'Choose a student on your roster.' }, { status: 400 });
  }
  const { student, failed } = await verifyRosterEnrollment(ctx, enrollmentId);
  if (failed) {
    return NextResponse.json({ error: 'Unable to verify student enrollment.' }, { status: 500 });
  }
  if (!student) {
    return NextResponse.json(
      { error: 'Student is not enrolled with this Program Holder.' },
      { status: 403 },
    );
  }
  const { error } = await ctx.db
    .from('holder_student_pace_targets')
    .delete()
    .eq('program_holder_id', ctx.holderId)
    .eq('enrollment_id', enrollmentId);
  return error
    ? NextResponse.json({ error: 'Unable to clear the pace target.' }, { status: 500 })
    : NextResponse.json({ ok: true, lessonsPerWeek: null });
}
