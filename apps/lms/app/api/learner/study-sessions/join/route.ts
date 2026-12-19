import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Join by study-session id (the shareable code): adds the signed-in learner
// as a room participant, then returns the meeting room path.
export async function POST(request: Request) {
  const auth = await createClient();
  const { user } = await getVerifiedUser(auth);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const sessionId = String(body.sessionId || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
    return NextResponse.json({ error: 'Enter a valid meeting code.' }, { status: 400 });
  }
  const db = await requireAdminClient();
  const { data: session } = await db
    .from('study_sessions')
    .select('id,title,meeting_url,status,scheduled_at,duration_minutes')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session?.meeting_url || session.status === 'cancelled') {
    return NextResponse.json({ error: 'That meeting code was not found.' }, { status: 404 });
  }
  const roomId = session.meeting_url.split('/').filter(Boolean).pop();
  if (!roomId) return NextResponse.json({ error: 'That meeting has no room.' }, { status: 404 });
  const { data: existing } = await db
    .from('communication_room_participants')
    .select('id')
    .eq('room_id', roomId)
    .eq('profile_id', user.id)
    .maybeSingle();
  if (!existing) {
    const { data: profile } = await db.from('profiles').select('full_name,email').eq('id', user.id).maybeSingle();
    const { error } = await db.from('communication_room_participants').insert({
      room_id: roomId,
      profile_id: user.id,
      email: profile?.email || user.email || null,
      display_name: profile?.full_name || user.email || 'Learner',
      role: 'participant',
      invite_status: 'accepted',
    });
    if (error) return NextResponse.json({ error: 'Unable to join this meeting.' }, { status: 500 });
  }
  return NextResponse.json({ meetingUrl: session.meeting_url, title: session.title });
}
