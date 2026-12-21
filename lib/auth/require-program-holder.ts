import { cache } from 'react';
import { siteUrls } from '@/lib/utils/site-urls';
import { requireAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import { requirePortalAccess } from '@/lib/auth/portal-access';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { resolveProgramHolderPhoto } from '@/lib/program-holder/profile-photo';

interface ProgramHolderProfile {
  id: string;
  role: string;
  full_name?: string;
  email?: string;
  program_holder_id: string | null;
  tenant_id?: string | null;
  avatar_url?: string | null;
}

export interface ProgramHolderScopedContext {
  mode: 'holder';
  isPlatformAdmin: false;
  user: { id: string; email?: string };
  profile: ProgramHolderProfile;
  holderId: string;
  tenantId: string | null;
  programIds: string[];
  db: any;
}

export interface ProgramHolderAdminContext {
  mode: 'admin';
  isPlatformAdmin: true;
  user: { id: string; email?: string };
  profile: ProgramHolderProfile;
  holderId: null;
  tenantId: null;
  programIds: string[];
  db: any;
}

export interface ProgramHolderPreviewContext {
  mode: 'preview';
  isPlatformAdmin: true;
  user: { id: string; email?: string };
  profile: ProgramHolderProfile;
  holderId: string;
  tenantId: string | null;
  programIds: string[];
  db: any;
}

export type ProgramHolderContext =
  | ProgramHolderScopedContext
  | ProgramHolderAdminContext
  | ProgramHolderPreviewContext;

export interface ProgramHolderAssignment {
  program_id: string;
  status: string | null;
}

/**
 * Every program assignment on the holder's record, with its state.
 *
 * Admin counts a holder's programs from ALL assignment rows regardless of
 * status (apps/admin/app/program-holders/[id]/page.tsx), while this resolver
 * used to keep only status='active' rows — so a holder with assigned but
 * not-yet-active programs saw "No approved programs are connected yet"
 * while admin showed the assignments. Portal and admin now read the same
 * set; the state travels with the row so surfaces can label it honestly.
 */
export async function resolveProgramAssignmentsForHolder(
  db: any,
  holderId: string,
): Promise<ProgramHolderAssignment[]> {
  const { data, error } = await db
    .from('program_holder_programs')
    .select('program_id, status')
    .eq('program_holder_id', holderId);
  if (error) throw new Error('PROGRAM_HOLDER_PROGRAMS_UNAVAILABLE');
  return (data || []) as ProgramHolderAssignment[];
}

async function resolveProgramIdsForHolder(db: any, holderId: string): Promise<string[]> {
  const [{ data: holder, error: featuresError }, assignments] = await Promise.all([
    db.from('program_holders').select('features').eq('id', holderId).maybeSingle(),
    resolveProgramAssignmentsForHolder(db, holderId),
  ]);

  if (featuresError) throw new Error('PROGRAM_HOLDER_PROGRAMS_UNAVAILABLE');
  const regional = holder?.features?.regional_assignment;
  if (regional?.all_programs_in_region === true) {
    const { data: regionalPrograms, error: regionalError } = await db
      .from('programs')
      .select('id')
      .eq('is_active', true)
      .eq('status', 'active');
    if (regionalError) throw new Error('PROGRAM_HOLDER_PROGRAMS_UNAVAILABLE');
    const inactive = new Set(assignments.filter((item) => item.status !== 'active').map((item) => item.program_id));
    return (regionalPrograms || []).map((row: { id: string }) => row.id).filter((id: string) => !inactive.has(id));
  }

  return assignments.filter((item) => item.status === 'active').map((item) => item.program_id);
}

const HOLDER_ROLES = ['program_holder', 'programholder', 'site_coordinator'];

/**
 * Verify a preview target's holder link before any holder data is served.
 *
 * The admin preview button targets program_holders.user_id, but the portal
 * used to resolve the holder from profiles.program_holder_id alone and
 * never checked the two links against each other — a stale profile link
 * silently served a DIFFERENT holder's dashboard (the Dec 7, 2026 sweep
 * found previews landing on other holders' records), and when the check
 * quietly failed the request fell through to the neutral admin preview,
 * so the header reverted to the admin mid-navigation. A mismatch now fails
 * closed, and a holder that is not live (archived/inactive/terminated)
 * sends the admin back to the holder's admin record — where its status is
 * shown — instead of opening a live workspace for it.
 */
export async function resolveVerifiedPreviewHolder(
  db: any,
  targetProfile: ProgramHolderProfile,
): Promise<{ holderId: string; programIds: string[] } | null> {
  if (!targetProfile?.program_holder_id || !HOLDER_ROLES.includes(targetProfile.role)) {
    return null;
  }
  const holderId = targetProfile.program_holder_id;
  const { data: holder, error } = await db
    .from('program_holders')
    .select('id, user_id, status, mou_terminated, suspended_at, terminated_at, features')
    .eq('id', holderId)
    .maybeSingle();
  if (error) throw new Error('PROGRAM_HOLDER_LOOKUP_UNAVAILABLE');
  if (!holder || holder.user_id !== targetProfile.id) {
    redirect('/unauthorized');
  }
  const notLive =
    holder.mou_terminated ||
    holder.suspended_at ||
    holder.terminated_at ||
    holder.features?.portal_access_archived === true ||
    ['inactive', 'suspended', 'terminated', 'rejected', 'archived'].includes(holder.status);
  if (notLive) {
    redirect(`${siteUrls.admin}/program-holders/${holder.id}?preview=holder-not-active`);
  }
  const programIds = await resolveProgramIdsForHolder(db, holderId);
  return { holderId, programIds };
}

/**
 * Canonical Program Holder portal context.
 *
 * Program Holder users remain strictly scoped to their approved holder record.
 * The active platform `admin` role receives oversight access without being
 * assigned a fake holder/tenant identity.
 */
async function resolveProgramHolderContext(allowPendingApproval: boolean): Promise<ProgramHolderContext> {
  const db = await requireAdminClient();

  // A cross-domain Admin preview arrives with a short-lived signed handoff
  // cookie, not an LMS Supabase session. Resolve that verified handoff before
  // the normal role guard so the preview does not bounce through /login.
  const handoffPreview = await resolvePortalPreviewSubject(db, null);
  if (handoffPreview.previewing && handoffPreview.userId) {
    const { data: targetProfile } = await db
      .from('profiles')
      .select('id,role,full_name,email,program_holder_id,tenant_id,avatar_url')
      .eq('id', handoffPreview.userId)
      .maybeSingle();
    const verified = targetProfile
      ? await resolveVerifiedPreviewHolder(db, targetProfile as ProgramHolderProfile)
      : null;
    if (verified && targetProfile) {
      return {
        mode: 'preview',
        isPlatformAdmin: true,
        user: { id: targetProfile.id, email: targetProfile.email || undefined },
        profile: { ...targetProfile, avatar_url: await resolveProgramHolderPhoto(db, targetProfile, verified.holderId) },
        holderId: verified.holderId,
        tenantId: targetProfile.tenant_id ?? null,
        programIds: verified.programIds,
        db,
      };
    }
  }

  const access = await requirePortalAccess('programholder');

  if (access.isPlatformAdmin) {
    const preview = await resolvePortalPreviewSubject(db, access.user.id);
    if (preview.previewing && preview.userId !== access.user.id) {
      const { data: targetProfile } = await db
        .from('profiles')
        .select('id,role,full_name,email,program_holder_id,tenant_id,avatar_url')
        .eq('id', preview.userId)
        .maybeSingle();
      const verified = targetProfile
        ? await resolveVerifiedPreviewHolder(db, targetProfile as ProgramHolderProfile)
        : null;
      if (verified && targetProfile) {
        return {
          mode: 'preview',
          isPlatformAdmin: true,
          user: { id: targetProfile.id, email: targetProfile.email || undefined },
          profile: { ...targetProfile, avatar_url: await resolveProgramHolderPhoto(db, targetProfile, verified.holderId) },
          holderId: verified.holderId,
          tenantId: targetProfile.tenant_id ?? null,
          programIds: verified.programIds,
          db,
        };
      }
    }
  }

  if (access.profile.is_active === false || access.profile.suspended === true) redirect('/unauthorized');
  const profile: ProgramHolderProfile = {
    id: access.profile.id,
    role: access.profile.role,
    full_name: access.profile.full_name,
    email: access.profile.email,
    program_holder_id: access.profile.program_holder_id ?? null,
    tenant_id: access.profile.tenant_id ?? null,
    avatar_url: access.profile.avatar_url ?? null,
  };

  if (access.isPlatformAdmin) {
    return {
      mode: 'admin',
      isPlatformAdmin: true,
      user: access.user,
      profile,
      holderId: null,
      tenantId: null,
      programIds: [],
      db,
    };
  }

  let holderId = profile.program_holder_id;
  if (!holderId) {
    // Duplicate-tolerant fallback (same pattern as getProgramHolderContext
    // below): a bare .maybeSingle() on user_id errors in PostgREST when a
    // user has duplicate program_holders rows, and the holder got an error
    // page instead of her portal. order + limit(1) picks a single row, and
    // ordering by approved_at (descending, nulls last) then created_at
    // (descending) makes an approved/active duplicate win over a
    // pending/rejected one. Only WHICH row is picked changes — the strict
    // cross-checks on the picked row below (user_id match, status flags,
    // archived features) are unchanged.
    const { data: ownedHolder, error } = await db
      .from('program_holders')
      .select('id')
      .eq('user_id', access.user.id)
      .order('approved_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error('PROGRAM_HOLDER_LOOKUP_UNAVAILABLE');
    holderId = ownedHolder?.id ?? null;
  }
  if (!holderId) redirect(`${siteUrls.apply}/program-holder?status=pending`);
  profile.program_holder_id = holderId;

  const { data: holder, error: holderError } = await db
    .from('program_holders')
    .select('user_id, status, mou_signed, approved_at, payout_status, mou_terminated, suspended_at, terminated_at, features')
    .eq('id', holderId)
    .maybeSingle();

  if (holderError) throw new Error('PROGRAM_HOLDER_LOOKUP_UNAVAILABLE');
  if (!holder) redirect(`${siteUrls.apply}/program-holder?status=pending`);
  if (holder.user_id !== access.user.id) redirect('/unauthorized');
  if (holder.mou_terminated || holder.suspended_at || holder.terminated_at || holder.features?.portal_access_archived === true || ['inactive','suspended','terminated','rejected','archived'].includes(holder.status)) redirect('/unauthorized');
  if (!allowPendingApproval && (!['approved', 'active', 'approved_pending_mou'].includes(holder.status) || !holder.approved_at)) {
    redirect('/program-holder/onboarding?status=pending-approval');
  }
  // Program Holders may view their dashboard while completing onboarding.
  // Money movement and other privileged actions enforce the full checklist
  // independently; an unsigned MOU must never make student records invisible.

  const programIds = await resolveProgramIdsForHolder(db, holderId);
  profile.avatar_url = await resolveProgramHolderPhoto(db, profile, holderId);

  return {
    mode: 'holder',
    isPlatformAdmin: false,
    user: access.user,
    profile,
    holderId,
    tenantId: profile.tenant_id ?? null,
    programIds,
    db,
  };
}

// Memoized per request: the holder layout, the page, the workspace
// loader, and the client-called API routes each resolve the holder
// context independently, and the uncached chain (auth, profile, holder,
// programs, photo) was re-executed in full for every one of them — a
// structural reason holder tabs took 10–45s (Dec 7, 2026 sweep). React
// cache() collapses those to one resolution per request; the boolean
// key keeps the two approval modes distinct.
const cachedResolveProgramHolderContext = cache(resolveProgramHolderContext);

export function requireProgramHolder(
  options: { allowPendingApproval?: boolean } = {},
): Promise<ProgramHolderContext> {
  return cachedResolveProgramHolderContext(options.allowPendingApproval === true);
}

export async function requireProgramAccess(programId: string): Promise<ProgramHolderContext> {
  const ctx = await requireProgramHolder();
  if (ctx.mode === 'admin') return ctx;
  if (!ctx.programIds.includes(programId)) {
    redirect('/program-holder/dashboard?error=access-denied');
  }
  return ctx;
}

export async function getProgramHolderContext(db: any, userId: string) {
  const { data: profile } = await db
    .from('profiles')
    .select('id, role, program_holder_id')
    .eq('id', userId)
    .maybeSingle();

  // Same two-key resolution as resolveProgramHolderContext above:
  // profiles.program_holder_id first, program_holders.user_id as the
  // fallback. This helper previously honored only the profile link, so
  // a holder whose profile link was null/stale resolved here as no
  // holder at all while the portal resolver found them. The fallback
  // read is duplicate-tolerant (order + limit(1)) so duplicate holder
  // rows for one user_id cannot make it error out. No email-based
  // matching: identity stays auth-uid keyed.
  let holderId = profile?.program_holder_id as string | null | undefined;
  if (!holderId) {
    const { data: ownedHolder } = await db
      .from('program_holders')
      .select('id')
      .eq('user_id', userId)
      .order('approved_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    holderId = ownedHolder?.id ?? null;
  }
  if (!holderId) return null;

  const programIds = await resolveProgramIdsForHolder(db, holderId);

  return {
    holderId,
    programIds,
  };
}
