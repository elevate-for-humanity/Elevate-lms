import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import {
  INVICTA_MEDIA_GENERATION_UPGRADE_CTA,
  invictaComputeGateForAccess,
} from '@/lib/invicta/compute-tier';
import { getInvictaCreditBalance } from '@/lib/invicta/credits';
import {
  MEDIA_DAILY_INCLUDED,
  countInvictaMediaToday,
  createInvictaImage,
  listInvictaMediaItems,
  mediaImageCharge,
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
 * The signed-in customer's own media creations, newest first, plus the
 * metering state for the surface: how many they created today, how
 * many a day are included, what the next image costs, and the wallet
 * balance the charge would draw from.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user, supabase } = resolved;

  const db = await requireAdminClient();

  const items = await listInvictaMediaItems(db, user.id);
  const access = await getInvictaAccess(user.id, supabase);
  const computeGate = invictaComputeGateForAccess(access);
  const todayCount = await countInvictaMediaToday(db, user.id);
  const balance = access.isAdmin ? null : await getInvictaCreditBalance(db, user.id);
  return NextResponse.json({
    items,
    usage: {
      createdToday: todayCount,
      includedPerDay: MEDIA_DAILY_INCLUDED,
      nextImageCredits: access.isAdmin ? 0 : mediaImageCharge(todayCount).credits,
      balance,
      // Picture generation is a paid-plan capability (owner rule,
      // Dec 28, 2026): on trial/standard standing the surface shows
      // the upgrade door instead of a create form that would fail.
      generation: {
        allowed: computeGate.mediaGenerationAllowed,
        upgradeUrl: computeGate.upgradeUrl,
      },
    },
  });
}

/**
 * POST /api/apps/invicta/media  { prompt }
 *
 * Create an image with the platform's configured image service.
 * Creation is a PAID-PLAN capability (owner rule, Dec 28, 2026 —
 * lib/invicta/compute-tier.ts): trial and standard standing can
 * browse their library but cannot generate; the refusal below is
 * the upgrade door, returned before any metering or provider
 * spend, never a mid-job failure. On a paid plan, the first
 * MEDIA_DAILY_INCLUDED images each day are included; past that,
 * each image is charged INVICTA_CREDIT_COSTS.media_image credits
 * through the credit ledger — charged only when the generation
 * succeeds (owner ruling Dec 27, 2026). The creation is recorded
 * in invicta_media_items with its prompt, provider, and the
 * credits it cost.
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

  // Plan gate (owner rule, Dec 28, 2026): picture generation is a
  // paid-tier capability. Trial/standard standing gets the upgrade
  // door here — before any metering or provider spend.
  const computeGate = invictaComputeGateForAccess(access);
  if (!computeGate.mediaGenerationAllowed) {
    return NextResponse.json(
      { ...INVICTA_MEDIA_GENERATION_UPGRADE_CTA, upgradeUrl: computeGate.upgradeUrl },
      { status: 403 },
    );
  }

  const db = await requireAdminClient();

  const todayCount = await countInvictaMediaToday(db, user.id);
  const charge = mediaImageCharge(todayCount);
  const metered = !charge.included && !access.isAdmin;

  if (metered) {
    // Pre-flight: refuse before any provider spend when the balance
    // plainly cannot cover the charge. The debit inside
    // createInvictaImage re-checks authoritatively at charge time.
    const balance = await getInvictaCreditBalance(db, user.id);
    if (balance < charge.credits) {
      return NextResponse.json(
        {
          error: `You have used your ${MEDIA_DAILY_INCLUDED} included images today. Each additional image costs ${charge.credits} credit, and your balance is ${balance}. Buy a credit pack to keep creating.`,
          code: 'insufficient_credits',
          balance,
          upgradeUrl: access.upgradeUrl,
        },
        { status: 402 },
      );
    }
  }

  try {
    const result = await createInvictaImage(db, user.id, prompt, {
      metered,
      isAdmin: access.isAdmin,
    });
    if (result.ok === false) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.code,
          balance: result.balance,
          upgradeUrl: access.upgradeUrl,
        },
        { status: result.code === 'insufficient_credits' ? 402 : 503 },
      );
    }
    return NextResponse.json(
      { item: result.item, charged: result.charged, balance: result.balance },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'The image could not be created.' },
      { status: 502 },
    );
  }
}
