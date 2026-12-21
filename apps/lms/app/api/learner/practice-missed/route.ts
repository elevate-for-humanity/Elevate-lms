import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Server-side spaced-repetition queue for practice-exam missed questions.
// Replaces per-device localStorage so review follows the learner.
export async function GET() {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await supabase
    .from('practice_missed_questions')
    .select('id,question,options,answer,explanation,source,missed_at,review_after,correct_streak')
    .eq('user_id', user.id)
    .lte('review_after', new Date().toISOString())
    .order('review_after', { ascending: true })
    .limit(50);
  if (error) return NextResponse.json({ error: 'Review queue unavailable' }, { status: 500 });
  return NextResponse.json({ questions: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const questions = Array.isArray(body.questions) ? body.questions.slice(0, 100) : [];
  const source = String(body.source || 'Practice exam').slice(0, 200);
  const now = new Date();
  const rows = questions
    .filter((q: any) => typeof q?.question === 'string' && Array.isArray(q?.options) && Number.isInteger(q?.answer))
    .map((q: any) => ({
      user_id: user.id,
      question_hash: createHash('sha256').update(q.question.trim().toLowerCase()).digest('hex'),
      question: q.question.slice(0, 4000),
      options: q.options.slice(0, 8).map((o: any) => String(o).slice(0, 1000)),
      answer: q.answer,
      explanation: typeof q.explanation === 'string' ? q.explanation.slice(0, 4000) : null,
      source,
      missed_at: now.toISOString(),
      review_after: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      correct_streak: 0,
      updated_at: now.toISOString(),
    }));
  if (!rows.length) return NextResponse.json({ saved: 0 });
  const { error } = await supabase
    .from('practice_missed_questions')
    .upsert(rows, { onConflict: 'user_id,question_hash' });
  if (error) return NextResponse.json({ error: 'Missed questions could not be saved' }, { status: 500 });
  return NextResponse.json({ saved: rows.length });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id || '');
  const correct = body.correct === true;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'Invalid question' }, { status: 400 });
  }
  const { data: row } = await supabase
    .from('practice_missed_questions')
    .select('id,correct_streak')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!row) return NextResponse.json({ error: 'Question not found' }, { status: 404 });
  const streak = correct ? (row.correct_streak || 0) + 1 : 0;
  if (streak >= 2) {
    const { error } = await supabase.from('practice_missed_questions').delete().eq('id', id).eq('user_id', user.id);
    if (error) return NextResponse.json({ error: 'Review could not be saved' }, { status: 500 });
    return NextResponse.json({ mastered: true });
  }
  const reviewAfter = new Date(Date.now() + (correct ? 48 : 12) * 60 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from('practice_missed_questions')
    .update({ correct_streak: streak, review_after: reviewAfter, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) return NextResponse.json({ error: 'Review could not be saved' }, { status: 500 });
  return NextResponse.json({ mastered: false, reviewAfter });
}
