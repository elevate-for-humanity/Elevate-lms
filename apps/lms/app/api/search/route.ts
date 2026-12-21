import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Learner search suggestions over published courses and active programs.
// RLS on the user client scopes what is visible; results are titles only.
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const q = (request.nextUrl.searchParams.get('q') || '').trim().slice(0, 80);
  const limit = Math.min(10, Math.max(1, Number(request.nextUrl.searchParams.get('limit') || 5) || 5));
  if (q.length < 2) return NextResponse.json({ results: [] });
  const pattern = `%${q.replace(/[%_]/g, '')}%`;
  const [courses, programs] = await Promise.all([
    supabase.from('courses').select('id,title,slug').eq('status', 'published').ilike('title', pattern).limit(limit),
    supabase.from('programs').select('id,title,slug').ilike('title', pattern).limit(limit),
  ]);
  const results = [
    ...(courses.data ?? []).map((c: any) => ({ id: c.id, title: c.title, type: 'course', href: `/lms/courses/${c.id}` })),
    ...(programs.data ?? []).map((p: any) => ({ id: p.id, title: p.title, type: 'program', href: '/lms/programs' })),
  ].slice(0, limit);
  return NextResponse.json({ results });
}
