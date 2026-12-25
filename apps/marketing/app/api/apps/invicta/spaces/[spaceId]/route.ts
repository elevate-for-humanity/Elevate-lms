import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { archiveInvictaSpace, updateInvictaSpace } from '@/lib/invicta/hub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 2000;

const SPACE_SETTING_KEYS = ['stack', 'environment', 'default_model', 'default_intensity'] as const;
type SpaceSettings = Partial<Record<(typeof SPACE_SETTING_KEYS)[number], string | null>>;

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
 * Validate + sanitize a space settings payload: only the four known keys
 * survive, and each value must be a string or null. Returns the sanitized
 * object, or an error message when the shape is wrong.
 */
function sanitizeSettings(raw: unknown): { settings: SpaceSettings } | { error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { error: 'Space settings must be an object.' };
  }
  const source = raw as Record<string, unknown>;
  const settings: SpaceSettings = {};
  for (const key of SPACE_SETTING_KEYS) {
    const value = source[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== 'string') {
      return { error: 'Space settings values must be strings or null.' };
    }
    // The guard above has already proven the value is a string or null;
    // the cast states it explicitly because this repo's tsconfig runs
    // with strictNullChecks off, under which the guard does not narrow
    // `unknown` for the assignment.
    settings[key] = value as string | null;
  }
  return { settings };
}

/**
 * PATCH /api/apps/invicta/spaces/[spaceId]  { name?, description?, settings?, archived? }
 *
 * Updates one of the signed-in customer's own spaces. A space the
 * customer does not own is indistinguishable from a missing one (404).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { spaceId } = await params;
  const payload = await request.json().catch(() => ({}));

  const patch: {
    name?: string;
    description?: string;
    settings?: SpaceSettings;
    archived?: boolean;
  } = {};

  if (payload?.name !== undefined) {
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'Space name is required.' }, { status: 400 });
    }
    if (name.length > MAX_NAME_LENGTH) {
      return NextResponse.json(
        { error: `Space name is too long (max ${MAX_NAME_LENGTH} characters).` },
        { status: 400 },
      );
    }
    patch.name = name;
  }
  if (payload?.description !== undefined) {
    if (typeof payload.description !== 'string') {
      return NextResponse.json({ error: 'Space description must be a string.' }, { status: 400 });
    }
    if (payload.description.length > MAX_DESCRIPTION_LENGTH) {
      return NextResponse.json(
        { error: `Space description is too long (max ${MAX_DESCRIPTION_LENGTH} characters).` },
        { status: 400 },
      );
    }
    patch.description = payload.description;
  }
  if (payload?.settings !== undefined) {
    const sanitized = sanitizeSettings(payload.settings);
    if ('error' in sanitized) {
      return NextResponse.json({ error: sanitized.error }, { status: 400 });
    }
    patch.settings = sanitized.settings;
  }
  if (payload?.archived !== undefined) {
    if (typeof payload.archived !== 'boolean') {
      return NextResponse.json({ error: 'Space archived must be a boolean.' }, { status: 400 });
    }
    patch.archived = payload.archived;
  }

  const db = await requireAdminClient();

  const space = await updateInvictaSpace(db, user.id, spaceId, patch);
  if (!space) {
    return NextResponse.json({ error: 'Space not found.' }, { status: 404 });
  }
  return NextResponse.json({ space });
}

/**
 * DELETE /api/apps/invicta/spaces/[spaceId]
 *
 * Archives one of the signed-in customer's own spaces (records are
 * preserved; archiving is reversible through PATCH).
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { spaceId } = await params;

  const db = await requireAdminClient();

  const archived = await archiveInvictaSpace(db, user.id, spaceId);
  if (!archived) {
    return NextResponse.json({ error: 'Space not found.' }, { status: 404 });
  }
  return NextResponse.json({ archived: true });
}
