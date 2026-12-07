import { resolveCanonicalSlug } from '@/lib/programs/slug';
import {
  hostShopStateAliases,
  resolveHostShopDocuments,
} from '@/lib/partners/host-shop-document-status';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { resolveHostShopAdminPreview } from '@/lib/admin/host-shop-preview';
import { normalizeRole } from '@/lib/rbac/role-matrix';
import { getRegisteredProgramStandard } from '@/lib/apprenticeship/registered-program-contract';
import { getApprenticeshipRequiredHours } from '@/lib/compliance/apprenticeship';
import { HOST_SHOP_CONTENT_AGREEMENT_VERSION } from '@/lib/partners/host-shop-content-agreement';
import {
  getHostShopOnboardingPaths,
  resolveHostShopProgram,
} from '@/lib/partners/host-shop-onboarding';

export const HOST_SHOP_ADMIN_COOKIE = '__efh_host_shop_partner';

export type TradeTarget = {
  programSlug: string | null;
  hours: number | null;
  label: string;
  progressModel: 'competency_based' | 'hybrid' | 'time_based' | 'unconfigured';
  registered: boolean;
  competencyCount?: number;
  rtiHours?: number;
  maxHours?: number;
  rapidsCode?: string;
  mentorRatio?: string;
  blockingReason?: string;
};

export function resolveTradeTarget(programSlug: string | null | undefined): TradeTarget {
  const canonical = resolveCanonicalSlug(String(programSlug ?? ''));
  if (canonical === 'cosmetology-apprenticeship') {
    return {
      programSlug: canonical,
      hours: 2000,
      maxHours: 2500,
      label: 'Registered Hair Stylist / Cosmetologist Apprenticeship',
      progressModel: 'hybrid',
      registered: true,
      rtiHours: 154,
      rapidsCode: '0096HY V1',
      mentorRatio: '1:1',
    };
  }
  const registered = canonical ? getRegisteredProgramStandard(canonical) : null;
  if (registered) {
    return {
      programSlug: registered.canonicalProgramSlug,
      hours: null,
      label: `Registered ${registered.standard.occupationTitle} Apprenticeship`,
      progressModel: 'competency_based',
      registered: true,
      competencyCount: registered.completion.competencyCount,
      rtiHours: registered.completion.requiredRtiHours,
      rapidsCode: registered.standard.rapidsCode,
      mentorRatio: registered.standard.apprenticeToMentorRatio,
    };
  }

  const requiredHours = canonical ? getApprenticeshipRequiredHours(canonical) : null;
  if (requiredHours) {
    return {
      programSlug: canonical,
      hours: requiredHours,
      label: `${canonical.replaceAll('-', ' ')} — time-based apprenticeship`,
      progressModel: 'time_based',
      registered: false,
    };
  }

  return {
    programSlug: canonical || null,
    hours: null,
    label: canonical
      ? `${canonical.replaceAll('-', ' ')} — registered standard not configured`
      : 'Registered apprenticeship standard not configured',
    progressModel: 'unconfigured',
    registered: false,
    blockingReason:
      'No active approved registered-program standard is configured for this occupation. Regulated apprenticeship progress is blocked until the sponsor standard is represented in the canonical contract.',
  };
}

type PartnerRecord = {
  id: string;
  partner_application_id?: string | null;
  partner_type?: string | null;
  program_type?: string | null;
  programs?: string[] | null;
  approval_status?: string | null;
  status?: string | null;
  is_active?: boolean | null;
  mou_signed?: boolean | null;
  onboarding_completed?: boolean | null;
  documents_verified?: boolean | null;
  verification_status?: string | null;
  name?: string | null;
  phone?: string | null;
  logo_url?: string | null;
  media_gallery?: unknown;
  public_slug?: string | null;
  supervisor_name?: string | null;
  supervisor_license_number?: string | null;
  compensation_model?: string | null;
  workers_comp_status?: string | null;
  has_general_liability?: boolean | null;
  can_supervise_and_verify?: boolean | null;
  city?: string | null;
  state?: string | null;
};

type HourRow = {
  source_type: string | null;
  user_id: string | null;
  host_shop_id: string | null;
  program_slug: string | null;
  status: string | null;
  approval_status: string | null;
  accepted_hours: number | string | null;
  hours: number | string | null;
  hours_claimed: number | string | null;
};

function numericHours(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isApproved(row: HourRow) {
  const status = String(row.status || '')
    .trim()
    .toLowerCase();
  const accepted = new Set(['approved', 'verified', 'accepted', 'complete', 'completed', 'locked']);
  return (
    !['disputed', 'rejected', 'draft', 'pending', 'submitted'].includes(status) &&
    accepted.has(status)
  );
}

function isPending(row: HourRow) {
  const approval = String(row.approval_status || '')
    .trim()
    .toLowerCase();
  const status = String(row.status || '')
    .trim()
    .toLowerCase();
  const pending = new Set(['pending', 'submitted', 'awaiting_review']);
  return pending.has(approval) || pending.has(status);
}

export async function resolvePartnerForBoard(db: any, userId: string): Promise<PartnerRecord> {
  // Platform administrators audit a specifically selected Host Shop. Resolve
  // that selection before ordinary memberships so an admin's unrelated partner
  // membership cannot capture the request and send the session into onboarding.
  const { data: profile } = await db.from('profiles').select('role').eq('id', userId).maybeSingle();
  const role = normalizeRole(profile?.role);
  if (role && ['admin', 'super_admin'].includes(role)) {
    const cookieStore = await cookies();
    const preview = await resolveHostShopAdminPreview();
    const selectedPartnerId =
      preview?.actorId === userId
        ? preview.partnerId
        : cookieStore.get(HOST_SHOP_ADMIN_COOKIE)?.value;
    if (!selectedPartnerId) throw new Error('HOST_SHOP_ADMIN_PARTNER_REQUIRED');

    const { data: selectedPartner, error: selectedPartnerError } = await db
      .from('partners')
      .select(
        'id, partner_application_id, partner_type, program_type, programs, approval_status, status, is_active, mou_signed, onboarding_completed, documents_verified, verification_status, name, logo_url, media_gallery, public_slug, phone, supervisor_name, supervisor_license_number, compensation_model, workers_comp_status, has_general_liability, can_supervise_and_verify, city, state',
      )
      .eq('id', selectedPartnerId)
      .maybeSingle();
    if (selectedPartnerError || !selectedPartner)
      throw new Error('HOST_SHOP_ADMIN_PARTNER_REQUIRED');
    return selectedPartner as PartnerRecord;
  }

  const { data: partnerLinks, error: partnerLinkError } = await db
    .from('partner_users')
    .select(
      'partner_id, role, status, partners(id, partner_application_id, partner_type, program_type, programs, approval_status, status, is_active, mou_signed, onboarding_completed, documents_verified, verification_status, name, logo_url, media_gallery, public_slug, phone, supervisor_name, supervisor_license_number, compensation_model, workers_comp_status, has_general_liability, can_supervise_and_verify, city, state)',
    )
    .eq('user_id', userId)
    .eq('status', 'active');

  if (partnerLinkError)
    throw new Error(`HOST_SHOP_MEMBERSHIP_QUERY_FAILED:${partnerLinkError.message}`);

  // Never select an unapproved partner or a membership without a Host Shop
  // management role, even if the user had historical staff access.
  const hostMemberRoles = new Set(['owner', 'partner_admin', 'admin', 'supervisor', 'mentor', 'manager']);
  const partnerLink = (partnerLinks || []).find((row: any) =>
    row?.partner_id && row?.partners &&
    hostMemberRoles.has(String(row.role || '').toLowerCase()) &&
    row.partners.status === 'active' &&
    row.partners.approval_status === 'approved' &&
    row.partners.is_active !== false);
  if (partnerLink?.partner_id && partnerLink.partners) {
    return partnerLink.partners as unknown as PartnerRecord;
  }

  throw new Error('HOST_SHOP_ACCESS_DENIED');
}

export async function getHostShopAdminPartnerOptions() {
  const db = await requireAdminClient();
  const { data, error } = await db
    .from('partners')
    .select(
      'id, name, partner_type, program_type, programs, approval_status, status, verification_status, city, state',
    )
    .order('name', { ascending: true });
  if (error) throw new Error(`HOST_SHOP_PARTNER_OPTIONS_FAILED:${error.message}`);
  return (data ?? []).filter((partner: any) => {
    const values = [
      partner.partner_type,
      partner.program_type,
      ...(Array.isArray(partner.programs) ? partner.programs : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return /(barber|cosmet|nail|esthetic|salon|shop|training_site)/.test(values);
  });
}

// Layout and nested pages request the same board during one render. Sharing the
// result avoids repeating the entire set of database reads on every navigation.
export const getHostShopBoard = cache(async function getHostShopBoard(userId: string) {
  const db = await requireAdminClient();
  const partner = await resolvePartnerForBoard(db, userId);
  const unavailableData: string[] = [];

  const [{ data: partnerShops, error: partnerShopError }, { data: staffLinks, error: staffError }] =
    await Promise.all([
      db
        .from('shops')
        .select('id, name, city, state, active, partner_id')
        .eq('partner_id', partner.id)
        .eq('active', true),
      db
        .from('shop_staff')
        .select('shop_id, shops(id, name, city, state, active, partner_id)')
        .eq('user_id', userId),
    ]);
  // A Host Shop must retain access to its document center when an optional
  // reporting relation is temporarily unavailable. The partner-owned shops
  // query is authoritative; staff links only supplement it.
  if (partnerShopError) throw new Error(`HOST_SHOP_SHOPS_QUERY_FAILED:${partnerShopError.message}`);
  if (staffError)
    logger.warn('[host-shop-board] Optional staff links unavailable', {
      partnerId: partner.id,
      error: staffError.message,
    });

  const shopMap = new Map<string, any>();
  for (const shop of partnerShops || [])
    if (shop?.id && shop.active === true) shopMap.set(shop.id, shop);
  for (const row of staffLinks || []) {
    const shop = (row as any).shops;
    if (shop?.id && shop.active === true && shop.partner_id === partner.id)
      shopMap.set(shop.id, shop);
  }
  const shops = Array.from(shopMap.values());
  const shopIds = shops.map((shop) => shop.id as string);

  const { data: placements, error: placementsError } = shopIds.length
    ? await db
        .from('apprentice_placements')
        .select(
          'id, student_id, shop_id, program_slug, status, start_date, supervisor_user_id, profiles(full_name, email)',
        )
        .in('shop_id', shopIds)
        .eq('status', 'active')
    : { data: [], error: null };
  if (placementsError) unavailableData.push('apprentice placements');
  if (placementsError)
    logger.warn('[host-shop-board] Optional apprentice placements unavailable', {
      partnerId: partner.id,
      error: placementsError.message,
    });

  const apprentices = (placementsError ? [] : placements || []).map((placement: any) => ({
    id: placement.id,
    student_id: placement.student_id,
    shop_id: placement.shop_id,
    supervisor_user_id: placement.supervisor_user_id || null,
    name: placement.profiles?.full_name || 'Unknown',
    email: placement.profiles?.email || '',
    program_slug: placement.program_slug || null,
    discipline: placement.program_slug || null,
    start_date: placement.start_date,
    tradeInfo: resolveTradeTarget(placement.program_slug),
  }));
  const studentIds = apprentices.map((a) => a.student_id).filter(Boolean);
  const placementByStudent = new Map(
    apprentices.map((a) => [
      a.student_id,
      {
        shopId: a.shop_id,
        programSlug: a.program_slug,
        supervisorUserId: a.supervisor_user_id,
        tradeInfo: a.tradeInfo,
      },
    ]),
  );

  const workProgress: Record<
    string,
    { completed: number; required: number | null; progressModel: TradeTarget['progressModel'] }
  > = {};
  const practicalByStudent: Record<string, number> = {};
  let practicalServicesTotal = 0;
  let practicalRecentEntries: {
    id: string;
    service_name: string;
    performed_on: string;
    subject_type: string;
  }[] = [];
  let pendingHoursCount = 0;
  if (studentIds.length) {
    const { data: hourRows, error: hourError } = await db
      .from('hour_entries')
      .select(
        'user_id, host_shop_id, program_slug, source_type, status, approval_status, accepted_hours, hours, hours_claimed',
      )
      .in('user_id', studentIds);
    if (hourError) unavailableData.push('work hours');
    if (hourError)
      logger.warn('[host-shop-board] Optional hour records unavailable', {
        partnerId: partner.id,
        error: hourError.message,
      });
    for (const studentId of studentIds) {
      const target = placementByStudent.get(studentId)?.tradeInfo || resolveTradeTarget(null);
      workProgress[studentId] = {
        completed: 0,
        required: target.hours,
        progressModel: target.progressModel,
      };
    }
    for (const row of (hourError ? [] : hourRows || []) as HourRow[]) {
      if (!row.user_id || !workProgress[row.user_id]) continue;
      const placement = placementByStudent.get(row.user_id);
      if (!placement) continue;
      if (row.host_shop_id && row.host_shop_id !== placement.shopId) continue;
      if (placement.programSlug && row.program_slug && row.program_slug !== placement.programSlug)
        continue;
      if (isPending(row)) pendingHoursCount += 1;
      if (
        !isApproved(row) ||
        !['ojl', 'timeclock', 'manual', 'host_shop'].includes(row.source_type || '') ||
        placement.tradeInfo.progressModel === 'unconfigured'
      )
        continue;
      workProgress[row.user_id].completed += numericHours(
        row.accepted_hours ?? row.hours ?? row.hours_claimed,
      );
    }
  }

  const enrollmentByStudent = new Map<string, string>();
  const competencyProgress: Record<string, { completed: number; required: number }> = {};
  if (studentIds.length) {
    const { data: enrollmentRows, error: enrollmentError } = await db
      .from('program_enrollments')
      .select('id,user_id,student_id,program_slug,status,created_at')
      .or(`user_id.in.(${studentIds.join(',')}),student_id.in.(${studentIds.join(',')})`)
      .in('status', ['active', 'enrolled', 'in_progress', 'confirmed'])
      .order('created_at', { ascending: false });
    if (enrollmentError) unavailableData.push('program enrollments');
    for (const row of enrollmentRows || []) {
      const studentId = row.user_id || row.student_id;
      if (!studentId || enrollmentByStudent.has(studentId)) continue;
      const placement = placementByStudent.get(studentId);
      if (
        !placement ||
        !placement.tradeInfo.registered ||
        (placement.programSlug && row.program_slug && placement.programSlug !== row.program_slug)
      )
        continue;
      enrollmentByStudent.set(studentId, row.id);
    }
    const enrollmentIds = [...enrollmentByStudent.values()];
    const { data: competencyRows, error: competencyError } = enrollmentIds.length
      ? await db
          .from('apprentice_competency_records')
          .select('enrollment_id,competency_id,completed')
          .in('enrollment_id', enrollmentIds)
          .eq('completed', true)
      : { data: [], error: null };
    if (competencyError) unavailableData.push('competency records');
    const sets = new Map<string, Set<string>>();
    for (const row of competencyRows || []) {
      if (!sets.has(row.enrollment_id)) sets.set(row.enrollment_id, new Set());
      sets.get(row.enrollment_id)!.add(row.competency_id);
    }
    for (const [studentId, enrollmentId] of enrollmentByStudent.entries()) {
      const target = placementByStudent.get(studentId)?.tradeInfo;
      if (target?.registered && target.competencyCount) {
        competencyProgress[studentId] = {
          completed: sets.get(enrollmentId)?.size || 0,
          required: target.competencyCount,
        };
      }
    }
    // Mentor-verified practical services (cuts, colors, shaves, facials, …)
    // recorded by the Host Shop owner. Counts only verified, non-voided
    // entries so the dashboard never presents an unconfirmed service as done.
    // Filtering happens in code so the query uses only the universally
    // mocked chainable methods (select/in).
    const { data: practicalRows, error: practicalError } = enrollmentIds.length
      ? await db
          .from('host_shop_practical_service_entries')
          .select('id,enrollment_id,student_id,service_name,performed_on,subject_type,verified_at,voided_at')
          .in('enrollment_id', enrollmentIds)
      : { data: [], error: null };
    if (practicalError) unavailableData.push('practical services');
    const verifiedPracticalRows = (practicalError ? [] : practicalRows || []).filter(
      (row: any) => row.verified_at && !row.voided_at,
    );
    for (const row of verifiedPracticalRows) {
      const studentId = row.student_id as string;
      if (!studentId || !placementByStudent.has(studentId)) continue;
      practicalByStudent[studentId] = (practicalByStudent[studentId] || 0) + 1;
      practicalServicesTotal += 1;
    }
    practicalRecentEntries = verifiedPracticalRows
      .slice()
      .sort((a: any, b: any) =>
        String(b.performed_on || '').localeCompare(String(a.performed_on || '')),
      )
      .slice(0, 5)
      .map((row: any) => ({
        id: String(row.id),
        service_name: String(row.service_name || ''),
        performed_on: String(row.performed_on || ''),
        subject_type: String(row.subject_type || ''),
      }));
  }

  const programType = resolveHostShopProgram(partner);
  const tradeInfo = resolveTradeTarget(programType);
  const onboardingPaths = getHostShopOnboardingPaths(programType);

  const { data: programAccess, error: programAccessError } = await db
    .from('partner_program_access')
    .select('program_id')
    .eq('partner_id', partner.id)
    .is('revoked_at', null);
  if (programAccessError) unavailableData.push('assigned programs');
  const programIds = Array.from(
    new Set([
      programType,
      ...(programAccess || [])
        .map((row: { program_id?: string }) => row.program_id)
        .filter((v): v is string => Boolean(v)),
    ]),
  );
  // Occupations for the Programs page come from the shop's granted
  // program access, not only from its primary trade and current
  // placements: a shop with granted access but no placements yet used
  // to render no occupations at all (Dec 7, 2026 sweep).
  const accessProgramIds = programIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id));
  const { data: accessPrograms } = accessProgramIds.length
    ? await db.from('programs').select('id,title,name,slug').in('id', accessProgramIds)
    : { data: [] };
  const accessTargets = (accessPrograms || []).map((program: any) => {
    const target = resolveTradeTarget(program.slug);
    return { ...target, label: program.title || program.name || target.label };
  });
  const stateAliases = hostShopStateAliases(partner.state);
  const { data: dbRequirements, error: requirementsError } = await db
    .from('partner_document_requirements')
    .select('*')
    .in('program_id', [...programIds, 'ALL'])
    .in('state', stateAliases);
  if (requirementsError) unavailableData.push('document requirements');
  if (requirementsError)
    logger.warn('[host-shop-board] Using canonical document requirements fallback', {
      partnerId: partner.id,
      error: requirementsError.message,
    });
  const { data: uploadedDocs, error: uploadedDocsError } = await db
    .from('partner_documents')
    .select(
      'id, document_type, display_name, file_name, file_url, status, rejection_reason, expiration_date, uploaded_at',
    )
    .eq('partner_id', partner.id)
    .order('uploaded_at', { ascending: false });
  if (uploadedDocsError) unavailableData.push('uploaded documents');
  if (uploadedDocsError)
    logger.warn('[host-shop-board] Uploaded-document status temporarily unavailable', {
      partnerId: partner.id,
      error: uploadedDocsError.message,
    });

  const documentStatuses = resolveHostShopDocuments(
    programType,
    partner.state,
    requirementsError ? [] : dbRequirements || [],
    uploadedDocsError ? [] : uploadedDocs || [],
  );
  const missingDocuments = documentStatuses.filter(
    (d: any) => d.is_required && d.status !== 'accepted' && d.status !== 'pending',
  );
  const pendingDocuments = documentStatuses.filter(
    (d: any) => d.is_required && d.status === 'pending',
  );
  const acceptedDocumentCount = documentStatuses.filter(
    (d: any) => d.is_required && d.status === 'accepted',
  ).length;
  const requiredDocumentCount = documentStatuses.filter((d: any) => d.is_required).length;
  const documentsComplete =
    requiredDocumentCount > 0 && acceptedDocumentCount === requiredDocumentCount;
  const { data: contentAgreement, error: contentAgreementError } = await db
    .from('host_shop_content_agreements')
    .select('id')
    .eq('partner_id', partner.id)
    .eq('version', HOST_SHOP_CONTENT_AGREEMENT_VERSION)
    .maybeSingle();
  if (contentAgreementError) unavailableData.push('content-protection agreement');

  // Program readiness must exist before the first apprentice is placed too.
  const assignedTargets = [
    tradeInfo,
    ...accessTargets,
    ...apprentices.map((apprentice) => apprentice.tradeInfo),
  ];
  const uniqueTargets = (model?: TradeTarget['progressModel']) =>
    Array.from(
      new Map(
        assignedTargets
          .filter((target) => (model ? target.progressModel === model : target.registered))
          .map((target) => [target.programSlug || 'unknown', target]),
      ).values(),
    );
  const registeredPrograms = uniqueTargets();
  const timeBasedPrograms = uniqueTargets('time_based');
  const hybridPrograms = uniqueTargets('hybrid');
  const unconfiguredPrograms = uniqueTargets('unconfigured');

  return {
    unavailableData,
    // Why the apprentice list is empty, when it is: the board used to
    // swallow a placements query error into a silent zero, indistinguish-
    // able from "no apprentices assigned" (Dec 7, 2026 sweep — shops
    // with learners on file showed 0 placements with no explanation).
    placementsState: placementsError
      ? 'error'
      : shopIds.length === 0
        ? 'no-shop-linked'
        : apprentices.length === 0
          ? 'none-assigned'
          : 'ok',
    contentAgreementSigned: contentAgreementError ? undefined : Boolean(contentAgreement?.id),
    partner,
    shops,
    tradeKey: programType,
    tradeInfo,
    programType,
    onboardingPaths,
    registeredPrograms,
    hybridPrograms,
    timeBasedPrograms,
    unconfiguredPrograms,
    documentStatuses,
    uploadedDocuments: (uploadedDocs || []).map(({ id, file_name, display_name }) => ({ id, file_name, display_name })),
    missingDocuments,
    pendingDocuments,
    acceptedDocumentCount,
    requiredDocumentCount,
    documentsComplete,
    apprentices: apprentices.map((apprentice) => ({
      ...apprentice,
      ojt: workProgress[apprentice.student_id] || {
        completed: 0,
        required: null,
        progressModel: apprentice.tradeInfo.progressModel,
      },
      competency: competencyProgress[apprentice.student_id] || null,
      practical: { verified: practicalByStudent[apprentice.student_id] || 0 },
    })),
    pendingHoursCount,
    practicalServicesTotal,
    practicalRecentEntries,
  };
});
