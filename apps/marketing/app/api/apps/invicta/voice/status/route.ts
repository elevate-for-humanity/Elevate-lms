import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaSiteStatus } from '@/lib/invicta/voice-status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/voice/status
 *
 * The spoken answer to "What's going on with my site?" — composed
 * server-side from the signed-in customer's own records only (access,
 * credit wallet, workspace, and their own studio runs). The client
 * displays the text and speaks it through the platform's natural voice
 * endpoint; the words are identical either way, and nothing in them is
 * generated or guessed — see lib/invicta/voice-status.ts.
 */
export async function GET() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const db = await requireAdminClient();
  try {
    const { facts, text } = await getInvictaSiteStatus(db, user.id, supabase);
    return NextResponse.json({ text, facts, generatedAt: new Date().toISOString() });
  } catch {
    return NextResponse.json(
      { error: 'Your site status could not be loaded just now.' },
      { status: 500 },
    );
  }
}
