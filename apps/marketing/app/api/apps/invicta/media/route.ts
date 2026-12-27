import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import {
  MEDIA_DAILY_CAP,
  countInvictaMediaToday,
  createInvictaImage,
  listInvictaMediaItems,
  validateInvictaImagePrompt,
} from '@/lib/invicta/media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type AuthedUser = { id: string; email?: string };

/**
 * Shared session resolution for the Invicta customer API, mirroring the
 * jobs route idiom: a provider outage is a 503 (retryable), a missing
 * session is a 401. Every query below is scoped to the returned user's id
 * server-side — a client-supplied user id is never read or trusted.
 */
async function resolveCustomer(): Promise<
  { user: AuthedUser; supabase: Awaited<ReturnType<typeof createClient>> } | { response: NextResponse }
> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  return { user: { id: user.id, email: user.email }, supabase };
}

/**
 * GET /api/apps/invicta/media
 *
 * The signed-in customer's own media creations, newest first.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const items = await listInvictaMediaItems(db, user.id);
  return NextResponse.json({ items });
}

/**
 * POST /api/apps/invicta/media  { prompt }
 *
 * Create an image with the platform's configured image service.
 * Creation rides the customer's existing Invicta access (the same
 * entitlement jobs use) and a per-customer daily cap, so a trial
 * cannot become an unbounded provider bill. The creation is recorded
 * in invicta_media_items with its prompt and provider.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user, supabase } = resolved;

  const payload = await request.json().catch(() => ({}));
  let prompt: string;
  try {
    prompt = validateInvictaImagePrompt(payload as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Describe the image you want.' },
      { status: 400 },
    );
  }

  const access = await getInvictaAccess(user.id, supabase);
  if (!access.allowed) {
    return NextResponse.json(
      { error: 'An active Invicta plan or trial is required to create media.', upgradeUrl: access.upgradeUrl },
      { status: 403 },
    );
  }

  const db = await requireAdminClient();

  const todayCount = await countInvictaMediaToday(db, user.id);
  if (todayCount >= MEDIA_DAILY_CAP) {
    return NextResponse.json(
      { error: `You have created ${MEDIA_DAILY_CAP} images today — the daily cap. It resets tomorrow.` },
      { status: 429 },
    );
  }

  try {
    const item = await createInvictaImage(db, user.id, prompt);
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'The image could not be created.' },
      { status: 502 },
    );
  }
}
