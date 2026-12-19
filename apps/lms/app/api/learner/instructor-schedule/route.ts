// pre-auth-registry: exempt - the signed-in learner resolves only their own instructor.
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  describeSchedule,
  resolveStudentInstructor,
} from '@/lib/program-holder/instructor-schedule';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }
  try {
    const db = await requireAdminClient();
    // Scoped by the signed-in learner's own enrollments: the resolver
    // only ever returns the schedule of a holder the learner is
    // enrolled under, never another instructor's.
    const view = await resolveStudentInstructor(db, user.id);
    if (!view) {
      return NextResponse.json({ instructor: null });
    }
    return NextResponse.json({
      instructor: {
        name: view.instructorName,
        schedule: view.schedule,
        lines: view.schedule ? describeSchedule(view.schedule) : [],
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to load your instructor schedule.' },
      { status: 500 },
    );
  }
}
