import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { hostShopMatchSummary } from '@/lib/partners/host-shop-match-projection';
import { permittedHostShopProgramScopes, hostShopScopeAllowsRequest } from '@/lib/partners/host-shop-match-access';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

const HOST_SHOP_ADMIN_COOKIE = '__efh_host_shop_partner';
const PLATFORM_ADMIN_ROLES = new Set(['admin', 'super_admin']);
const HOST_ROLES = new Set(['partner', 'host_shop', 'host_shop_admin', 'program_holder']);
const APPRENTICE_ROLES = new Set([
  'student',
  'learner',
  'apprentice',
  'barber_apprentice',
  'cosmetology_apprentice',
]);

async function getContext() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) return null;

  const db = await requireAdminClient();
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('id, role, is_active, suspended')
    .eq('id', user.id)
    .maybeSingle();
  // Match detail and mutation routes must enforce the same account status
  // as portal pages before accessing service-role scoped student records.
  if (profileError) throw new Error('HOST_SHOP_PROFILE_LOOKUP_FAILED');
  if (!profile || profile.is_active === false || profile.suspended === true) return null;

  // Existing employers may also own Host Shops. Honor the same active
  // partner membership used by the shared portal role guard.
  let role = String(profile?.role || '').trim().toLowerCase();
  if (!PLATFORM_ADMIN_ROLES.has(role) && !HOST_ROLES.has(role)) {
    const { data: memberships, error: membershipError } = await db.from('partner_users')
      .select('role,status').eq('user_id', user.id).eq('status', 'active');
    if (membershipError) throw new Error('HOST_SHOP_MEMBERSHIP_LOOKUP_FAILED');
    if ((memberships || []).some((row: any) => ['owner','partner_admin','admin','supervisor','mentor','manager'].includes(row.role))) role = 'host_shop';
  }

  return {
    user,
    db,
    role,
  };
}

async function authorizedShopIds(db: any, userId: string, role: string) {
  let partnerIds: string[] = [];
  if (PLATFORM_ADMIN_ROLES.has(role)) {
    const selected = (await cookies()).get(HOST_SHOP_ADMIN_COOKIE)?.value;
    if (selected) partnerIds = [selected];
  } else if (HOST_ROLES.has(role)) {
    const { data: links, error } = await db.from('partner_users')
      .select('partner_id,role').eq('user_id', userId).eq('status', 'active');
    if (error) throw new Error('HOST_SHOP_MEMBERSHIP_LOOKUP_FAILED');
    partnerIds = Array.from(new Set((links || [])
      .filter((row: any) => ['owner','partner_admin','admin','supervisor','mentor','manager'].includes(
        String(row.role || '').toLowerCase(),
      )).map((row: any) => row.partner_id).filter(Boolean)));
  }
  if (!partnerIds.length) return [];
  const { data, error } = await db.from('shops')
    .select('id, partner_id, active, partners!inner(id, status, approval_status, is_active)')
    .eq('active', true)
    .eq('partners.status', 'active')
    .eq('partners.approval_status', 'approved')
    .neq('partners.is_active', false)
    .in('partner_id', partnerIds);
  if (error) throw new Error('HOST_SHOP_AUTHORIZED_SHOPS_UNAVAILABLE');
  return (data || []).map((shop: any) => shop.id).filter(Boolean);
}

async function loadRequest(db: any, id: string) {
  const { data } = await db
    .from('host_shop_match_requests')
    .select('id, apprentice_id, host_shop_id, program_slug, status, deleted_at')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  return data;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, db, role } = ctx;
  if (!PLATFORM_ADMIN_ROLES.has(role) && !HOST_ROLES.has(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const requestRecord = await loadRequest(db, id);
  if (!requestRecord) return NextResponse.json({ error: 'Request not found' }, { status: 404 });

  const shopIds = await authorizedShopIds(db, user.id, role);
  if (!requestRecord.host_shop_id || !shopIds.includes(requestRecord.host_shop_id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (!PLATFORM_ADMIN_ROLES.has(role) &&
      !hostShopScopeAllowsRequest(
        await permittedHostShopProgramScopes(db, user.id),
        requestRecord.host_shop_id,
        requestRecord.program_slug,
      )) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const status = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : '';
  const shopNotes = typeof body?.shop_notes === 'string' ? body.shop_notes.trim().slice(0, 4000) : null;
  if (!['approved', 'declined'].includes(status)) {
    return NextResponse.json({ error: 'Invalid status. Must be approved or declined.' }, { status: 400 });
  }

  const { data: result, error: rpcError } = await db.rpc('respond_host_shop_match_request', {
    p_request_id: id,
    p_responder_id: user.id,
    p_status: status,
    p_shop_notes: shopNotes,
  });

  if (rpcError) {
    const message = rpcError.message || 'Unable to respond to match request.';
    const conflict = /already resolved|no available apprentice slots/i.test(message);
    return NextResponse.json({ error: message }, { status: conflict ? 409 : 400 });
  }

  const { data: updated, error: loadError } = await db
    .from('host_shop_match_requests')
    .select(`
      id, apprentice_id, host_shop_id, status, created_at, program_slug,
      apprentice:profiles!host_shop_match_requests_apprentice_id_fkey(full_name, email)
    `)
    .eq('id', id)
    .single();

  if (loadError || !updated) return NextResponse.json({ error: 'Match updated; reload to verify the saved status.' }, { status: 503 });
  return NextResponse.json({ request: hostShopMatchSummary(updated) });
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, db, role } = ctx;
  const requestRecord = await loadRequest(db, id);
  if (!requestRecord) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (APPRENTICE_ROLES.has(role)) {
    if (requestRecord.apprentice_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  } else if (PLATFORM_ADMIN_ROLES.has(role) || HOST_ROLES.has(role)) {
    const shopIds = await authorizedShopIds(db, user.id, role);
    if (!requestRecord.host_shop_id || !shopIds.includes(requestRecord.host_shop_id)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (!PLATFORM_ADMIN_ROLES.has(role) &&
        !hostShopScopeAllowsRequest(
        await permittedHostShopProgramScopes(db, user.id),
        requestRecord.host_shop_id,
        requestRecord.program_slug,
      )) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  } else {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { data, error } = await db
    .from('host_shop_match_requests')
    .select(`
      id, apprentice_id, host_shop_id, status, created_at, program_slug,
      apprentice:profiles!host_shop_match_requests_apprentice_id_fkey(full_name, email)
    `)
    .eq('id', id)
    .single();

  if (error || !data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ request: hostShopMatchSummary(data) });
}
