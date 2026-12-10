import { isDeepStrictEqual } from 'node:util';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import type { AgentMessage, ConversationSession, AgentConfig } from '@/lib/studio/agent';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';

export const dynamic = 'force-dynamic';

interface StoredConversation {
  id: string;
  user_id: string;
  title: string;
  messages: AgentMessage[];
  config: AgentConfig;
  created_at: string;
  updated_at: string;
}

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const supabase = await requireAdminClient();

    const id = request.nextUrl.searchParams.get('id');
    const summary = request.nextUrl.searchParams.get('summary') === '1';
    const query = supabase
      .from('studio_conversations')
      .select(summary ? 'id,title,updated_at' : '*')
      .eq('user_id', auth.id)
      .order('updated_at', { ascending: false })
      .limit(50);
    if (id) query.eq('id', id);
    const { data, error } = await query;

    if (error) throw error;
    if (id && !data?.length)
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });

    return NextResponse.json({ conversations: data });
  } catch (error) {
    console.error('Error fetching conversations:', error);
    return NextResponse.json({ error: 'Failed to fetch conversations' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const supabase = await requireAdminClient();

    const body = await request.json();
    const { title, messages, config } = body;

    const { data, error } = await supabase
      .from('studio_conversations')
      .insert({
        user_id: auth.id,
        title: title || 'New Conversation',
        messages: messages || [],
        config: config || {},
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ conversation: data });
  } catch (error) {
    console.error('Error creating conversation:', error);
    return NextResponse.json({ error: 'Failed to create conversation' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const supabase = await requireAdminClient();

    const body = await request.json();
    const { id, title, messages, expectedUpdatedAt } = body;
    if (typeof id !== 'string' || (messages !== undefined && !Array.isArray(messages)) ||
        (expectedUpdatedAt !== undefined && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt)))))
      return NextResponse.json({ error: 'Invalid conversation update' }, { status: 400 });

    const readOwned = async () => {
      const result = await supabase.from('studio_conversations').select('id,messages,updated_at')
        .eq('id', id).eq('user_id', auth.id).maybeSingle();
      if (result.error) throw result.error;
      return result.data;
    };
    const conflict = (latest: unknown) => NextResponse.json(
      { error: 'The conversation changed. Its latest messages have been preserved.', conversation: latest },
      { status: latest ? 409 : 404 },
    );

    let revision = expectedUpdatedAt;
    if (messages && revision === undefined) {
      // Older clients do not send revisions. Accept their append only when it
      // retains the full existing transcript, then guard that revision too.
      const current = await readOwned();
      if (!current || !(current.messages ?? []).every((message: unknown, i: number) =>
        isDeepStrictEqual(message, messages[i]))) return conflict(current);
      revision = current.updated_at;
    }
    let update = supabase.from('studio_conversations')
      .update({ title, messages, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', auth.id);
    if (revision !== undefined) update = revision === null
      ? update.is('updated_at', null) : update.eq('updated_at', revision);
    const { data, error } = await update.select().maybeSingle();
    if (error) throw error;
    if (!data) return conflict(await readOwned());

    return NextResponse.json({ conversation: data });
  } catch (error) {
    console.error('Error updating conversation:', error);
    return NextResponse.json({ error: 'Failed to update conversation' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const supabase = await requireAdminClient();

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing conversation ID' }, { status: 400 });
    }

    const { error } = await supabase
      .from('studio_conversations')
      .delete()
      .eq('id', id)
      .eq('user_id', auth.id);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting conversation:', error);
    return NextResponse.json({ error: 'Failed to delete conversation' }, { status: 500 });
  }
}
