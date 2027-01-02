import { NextResponse } from 'next/server';
import { apiAuthGuard } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { isApprovedPaidEnrollment } from '@/lib/learner/approved-paid-admission.mjs';
import { GATE_ROW_COLUMNS } from '@/lib/enrollment/paid-access.mjs';
import { generateDeterministicId } from '@/lib/utils/id-generator';
import { answerLearner, learnerConversation } from '@/lib/ai-instructor/learner-conversation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Database = Awaited<ReturnType<typeof requireAdminClient>>;

async function resolveProgram(db: Database, studentId: string, requestedSlug?: string) {
  const { data, error } = await db.from('program_enrollments')
    .select(`${GATE_ROW_COLUMNS},program_id,program_slug,program:program_id(slug)`)
    .or(`user_id.eq.${studentId},student_id.eq.${studentId}`);
  if (error) throw new Error('Enrollment read unavailable');
  const allowed = new Map<string, string>();
  for (const row of data ?? []) {
    const program = Array.isArray(row.program) ? row.program[0] : row.program;
    const slug = program?.slug || row.program_slug;
    if (slug && row.program_id && isApprovedPaidEnrollment(row)) allowed.set(slug, row.program_id);
  }
  const slug = requestedSlug || (allowed.size === 1 ? [...allowed.keys()][0] : undefined);
  if (!slug && allowed.size > 1) {
    return NextResponse.json({ error: 'Choose a program to open its instructor chat.' }, { status: 409 });
  }
  if (!slug || !allowed.has(slug)) {
    return NextResponse.json({ error: 'An active program enrollment is required.' }, { status: 403 });
  }
  return { slug, id: allowed.get(slug)! };
}

async function findInstructor(db: Database, studentId: string, program: { slug: string; id: string }) {
  const assignment = await db.from('ai_instructor_assignments').select('instructor_id')
    .eq('student_id', studentId).eq('program_slug', program.slug).eq('status', 'active')
    .order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
  if (assignment.error) throw new Error('Assignment read unavailable');
  let instructorId = assignment.data?.instructor_id;
  if (!instructorId) {
    // Older enrollment writers linked an instructor to the program UUID.
    const legacy = await db.from('student_ai_instructors').select('instructor_id')
      .eq('student_id', studentId).eq('program_id', program.id).eq('is_active', true)
      .order('created_at').order('id').limit(1).maybeSingle();
    if (legacy.error) throw new Error('Assignment read unavailable');
    instructorId = legacy.data?.instructor_id;
  }
  if (!instructorId) return null;
  // No generated foreign-key relationship is required for either assignment layout.
  const instructor = await db.from('ai_instructors').select('id,system_prompt')
    .eq('id', instructorId).eq('active', true).maybeSingle();
  if (instructor.error) throw new Error('Instructor read unavailable');
  return instructor.data;
}

async function findSession(db: Database, studentId: string, slug: string) {
  const result = await db.from('ai_chat_sessions').select('id')
    .eq('student_id', studentId).eq('program_slug', slug)
    .order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
  if (result.error) throw new Error('Session read unavailable');
  return result.data;
}

async function handle(request: Request, write: boolean) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiAuthGuard(request);
  if (auth.error) return auth.error;
  const studentId = auth.userId;
  const body = write ? await request.json().catch(() => null) : null;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  const requestedSlug = write ? body?.programSlug : new URL(request.url).searchParams.get('programSlug');
  if ((write && !message) || (requestedSlug != null && (typeof requestedSlug !== 'string' || !requestedSlug.trim()))) {
    return NextResponse.json({ error: 'Invalid instructor chat request.' }, { status: 400 });
  }

  try {
    const db = await requireAdminClient();
    const program = await resolveProgram(db, studentId, requestedSlug?.trim());
    if (program instanceof NextResponse) return program;
    const session = await findSession(db, studentId, program.slug);
    if (!write) {
      if (!session) return NextResponse.json({ messages: [] });
      const history = await db.from('chat_messages').select('role,content,created_at')
        .eq('session_id', session.id).order('created_at').order('id');
      if (history.error) throw new Error('History read unavailable');
      return NextResponse.json({ messages: history.data ?? [] });
    }

    const instructor = await findInstructor(db, studentId, program);
    if (!instructor) return NextResponse.json({ error: 'No active instructor is assigned to this program.' }, { status: 403 });

    const sessionId = session?.id ?? generateDeterministicId(`learner-instructor:${studentId}:${program.slug}`);
    if (!session) {
      // Two first turns can arrive together. Use one session ID and preserve any existing session.
      const created = await db.from('ai_chat_sessions').upsert({
        id: sessionId, student_id: studentId, program_slug: program.slug, instructor_id: instructor.id,
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (created.error) throw new Error('Session write unavailable');
    }
    const history = await db.from('chat_messages').select('role,content')
      .eq('session_id', sessionId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(19);
    if (history.error) throw new Error('History read unavailable');

    // Append this request explicitly so the current question survives long histories and concurrent writes.
    const saved = await db.from('chat_messages').insert({ session_id: sessionId, sender_id: studentId, role: 'user', is_ai_generated: false, content: message });
    if (saved.error) throw new Error('Message write unavailable');
    const reply = await answerLearner({
      teachingContext: instructor.system_prompt ?? '',
      actorId: studentId,
      messages: [...learnerConversation([...(history.data ?? [])].reverse()), { role: 'user', content: message }],
      maxTokens: 500, signal: request.signal,
    });
    const recorded = await db.from('chat_messages').insert({ session_id: sessionId, sender_id: instructor.id, role: 'assistant', is_ai_generated: true, content: reply });
    if (recorded.error) throw new Error('Reply write unavailable');
    await db.from('student_onboarding').update({ ai_instructor_met: true })
      .eq('student_id', studentId).eq('ai_instructor_met', false);
    return NextResponse.json({ reply });
  } catch {
    return NextResponse.json({ error: 'Instructor chat is temporarily unavailable.' }, { status: 503 });
  }
}

export const GET = withApiAudit('/api/ai/chat', (req: Request) => handle(req, false));
export const POST = withApiAudit('/api/ai/chat', (req: Request) => handle(req, true));
