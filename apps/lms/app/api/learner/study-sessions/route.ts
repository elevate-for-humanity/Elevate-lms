import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { ensureLiveKitRoom, liveKitReadiness } from '@/lib/communications/livekit';
import { hydrateProcessEnv } from '@/lib/secrets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function platformWorkspace(db: any) {
  const existing = await db
    .from('communication_workspaces')
    .select('id,status')
    .is('tenant_id', null)
    .limit(1)
    .maybeSingle();
  if (existing.data || existing.error) return existing;
  return db
    .from('communication_workspaces')
    .insert({ tenant_id: null, name: 'Elevate Communications', status: 'active' })
    .select('id,status')
    .single();
}

export async function POST(request: Request) {
  const auth = await createClient();
  const { user } = await getVerifiedUser(auth);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const title = String(body.title || '').trim().slice(0, 180);
  const description = String(body.description || '').trim().slice(0, 2000) || null;
  const scheduledAt = body.scheduledAt ? new Date(String(body.scheduledAt)) : new Date();
  const duration = Number(body.durationMinutes || 60);
  if (!title || Number.isNaN(scheduledAt.getTime()) || !Number.isInteger(duration) || duration < 10 || duration > 480) {
    return NextResponse.json({ error: 'A title, valid date/time, and duration (10–480 minutes) are required.' }, { status: 400 });
  }

  await hydrateProcessEnv();
  if (!liveKitReadiness().ready) {
    return NextResponse.json({ error: 'Secure video is not connected yet. Please try again later.' }, { status: 503 });
  }
  const db = await requireAdminClient();
  const { data: workspace, error: workspaceError } = await platformWorkspace(db);
  if (workspaceError || !workspace?.id) {
    return NextResponse.json({ error: 'The communications workspace is unavailable.' }, { status: 503 });
  }
  const roomKey = `study-${user.id}-${crypto.randomUUID()}`;
  await ensureLiveKitRoom(roomKey, 50);
  const { data: room, error: roomError } = await db
    .from('communication_rooms')
    .insert({
      workspace_id: workspace.id,
      room_key: roomKey,
      title,
      description,
      room_type: 'classroom',
      host_profile_id: user.id,
      status: 'open',
      scheduled_at: scheduledAt.toISOString(),
      max_participants: 50,
      allow_screen_share: true,
      allow_chat: true,
    })
    .select('id')
    .single();
  if (roomError || !room) return NextResponse.json({ error: 'Unable to create the meeting room.' }, { status: 500 });

  const { data: profile } = await db.from('profiles').select('full_name,email').eq('id', user.id).maybeSingle();
  const { error: participantError } = await db.from('communication_room_participants').insert({
    room_id: room.id,
    profile_id: user.id,
    email: profile?.email || user.email || null,
    display_name: profile?.full_name || user.email || 'Host',
    role: 'host',
    invite_status: 'accepted',
  });
  if (participantError) return NextResponse.json({ error: 'Unable to add you to the meeting room.' }, { status: 500 });

  const meetingUrl = `/lms/meetings/${room.id}`;
  const { data: session, error: sessionError } = await db
    .from('study_sessions')
    .insert({
      title,
      description,
      host_id: user.id,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: duration,
      meeting_url: meetingUrl,
      status: 'scheduled',
    })
    .select('id,title,scheduled_at,duration_minutes,meeting_url,status')
    .single();
  if (sessionError || !session) return NextResponse.json({ error: 'Unable to save the study session.' }, { status: 500 });
  return NextResponse.json({ session }, { status: 201 });
}
