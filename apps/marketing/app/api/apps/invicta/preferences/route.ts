import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { INVICTA_INTENSITIES, INVICTA_MODELS } from '@/lib/invicta/model-catalog';
import { INVICTA_ENVIRONMENTS } from '@/lib/invicta/environments';
import {
  getInvictaPreferences,
  upsertInvictaPreferences,
  validateInvictaPreferencesPatch,
} from '@/lib/invicta/preferences';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET / PUT /api/apps/invicta/preferences
 *
 * The signed-in customer's Invicta personalization: default model,
 * default intensity, default environment, favorite models, and
 * per-workspace environment overrides (lib/invicta/preferences.ts,
 * table public.invicta_customer_preferences). Scoped to the session
 * user's id server-side — the route never reads a user id from the
 * request, so one customer's preferences can never be read or written
 * by another.
 */

async function resolveCustomer() {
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
    } as const;
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return {
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    } as const;
  }
  return { user: { id: user.id, email: user.email } } as const;
}

export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;

  const db = await requireAdminClient();
  const preferences = await getInvictaPreferences(db, resolved.user.id).catch(() => null);
  if (!preferences) {
    return NextResponse.json(
      { error: 'Your Invicta preferences could not be loaded.' },
      { status: 500 },
    );
  }
  return NextResponse.json({
    preferences,
    models: INVICTA_MODELS,
    intensities: INVICTA_INTENSITIES,
    environments: INVICTA_ENVIRONMENTS,
  });
}

export async function PUT(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Send a JSON object of preference fields.' }, { status: 400 });
  }

  let patch;
  try {
    patch = validateInvictaPreferencesPatch(body as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid preferences.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();
  try {
    const preferences = await upsertInvictaPreferences(db, resolved.user.id, patch);
    return NextResponse.json({ preferences });
  } catch {
    return NextResponse.json(
      { error: 'Your Invicta preferences could not be saved.' },
      { status: 500 },
    );
  }
}
