import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';
import { recordParisObservation } from '@/lib/ai/runtime/supervision';
import { ACHIEVE_HOLDER_ID } from '@/lib/program-holder/achieve-holder';
import {
  aggregateSnagClasses,
  classifySnags,
  isClosedHolderMou,
  summarizeSnags,
  NON_GATING_REQUIREMENT_TYPES,
  type ApplicationSnag,
  type EnrollmentFacts,
  type HostShopFacts,
  type ProgramHolderFacts,
  type SelfRepairIntent,
  type SnagFacts,
} from '@/lib/application-snags/convergence';
import { syncApplicationSnags, type SnagStoreClient } from '@/lib/application-snags/snag-store';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/**
 * Application-snags convergence reconciler (slice 1).
 *
 * GET does the work (the cron-scheduler pattern); POST is the same
 * idempotent run. Bounded to 120 enrollments, 40 host-shop applications,
 * 40 pending holder applications and a rotating page of 200 approvals.
 * No migration: repairs mirror triggers 20261208191500
 * (materialize requirement rows) and 20261208191600 (project documents
 * onto requirements + stamp documents_submitted_at) for rows those
 * triggers never saw, and project host-shop / program-holder approval
 * and MOU evidence that already exists. Every repair is forward-only
 * and re-guarded at write time, so re-running is a no-op.
 *
 * What cannot self-repair surfaces, aggregated by blocker+owner (never
 * per-student, never PII): a PARIS observation per class, plus one
 * deduped staff alert per day naming each blocker and its owner.
 * System divergence surfaces immediately, staff-owned past 48h,
 * applicant-owned past 72h. Unknown facts fail safe to advisory —
 * nothing here gates a student, and no human decision is overridden:
 * provisioning gaps that need a person go to staff (owner override
 * with audit), they are never fabricated by the reconciler.
 */

const ENROLLMENT_BATCH = 120;
const HOST_SHOP_BATCH = 40;
const STUCK_HOST_BATCH = 30;
const HOLDER_BATCH = 40;
const APPROVED_HOLDER_BATCH = 200;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'elevate4humanityedu@gmail.com';
const ALERT_TYPE = 'Application Snags';

// Filter before counting or limiting. A missing email is not proof of a
// fixture, and a lookalike domain must not hide a genuine application.
function excludeFixtures(column: 'email' | 'contact_email') {
  return `${column}.is.null,${column}.not.imatch."@qa[.]invalid[[:space:]]*$"`;
}

type Db = Awaited<ReturnType<typeof requireAdminClient>>;
type Row = Record<string, any>;
const sourceRoles = {
  enrollments: ['learner', 'apprentice'],
  host_shops: ['host_shop'],
  program_holders: ['program_holder'],
};
type Source = keyof typeof sourceRoles;

interface Gathered {
  facts: SnagFacts[];
  partialSources: Set<Source>;
  scanned: { enrollments: number; hostShops: number; programHolders: number };
  /** enrollmentId -> requirementType -> insert payload fields. */
  requirementTypeInfo: Map<string, Map<string, { title: string; description: string | null }>>;
  errors: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? 'unknown error');
}

interface CountedRows {
  data: Row[] | null;
  count: number | null;
  error: { message: string } | null;
}

function isIncomplete(result: CountedRows): boolean {
  return result.count == null || result.data == null || result.data.length !== result.count;
}

// PostgREST can silently return fewer rows than requested, even below our
// explicit limits. A partial evidence set cannot prove something is missing.
function checkedEvidence(result: CountedRows) {
  if (result.error) return result;
  if (isIncomplete(result)) {
    return { data: null, error: { message: 'incomplete result set' } };
  }
  return result;
}

// The API may impose its own smaller page cap. Advance by the actual rows
// returned, keeping the count and unique IDs stable across the whole read.
async function readEvidencePages(
  readRange: (start: number, end: number) => PromiseLike<CountedRows>,
): Promise<CountedRows> {
  const data: Row[] = [];
  const seen = new Set<string>();
  const pageSize = 1000;
  let expected: number | null = null;
  do {
    const page = await readRange(data.length, data.length + pageSize - 1);
    if (page.error) return page;
    expected ??= page.count;
    if (
      expected == null || page.count !== expected || !page.data ||
      data.length + page.data.length > expected ||
      (page.data.length === 0 && data.length < expected)
    ) {
      return { data: null, count: null, error: { message: 'incomplete result set' } };
    }
    for (const row of page.data) {
      if (row.id == null || seen.has(String(row.id))) {
        return { data: null, count: null, error: { message: 'missing or repeated evidence ID' } };
      }
      seen.add(String(row.id));
      data.push(row);
    }
  } while (data.length < expected);
  return { data, count: expected, error: null };
}

async function gatherEnrollments(
  db: Db,
  gathered: Gathered,
): Promise<EnrollmentFacts[]> {
  // Candidates: live enrollments whose documents step is not stamped.
  // No status filter beyond the triggers' revoked/cancelled exclusion,
  // so applied / payment_required / suspended enrollments are included.
  const enrollmentResult = await db
    .from('program_enrollments')
    .select(
      'id,user_id,student_id,program_id,program_slug,status,enrollment_state,documents_submitted_at,revoked_at,cancelled_at,created_at,programs:program_id(slug)',
      { count: 'exact' },
    )
    .is('revoked_at', null)
    .is('cancelled_at', null)
    .is('documents_submitted_at', null)
    .or(excludeFixtures('email'))
    .order('created_at', { ascending: true })
    .limit(ENROLLMENT_BATCH);
  const { data: enrollments, error } = enrollmentResult;
  if (error) throw new Error(`enrollments query failed: ${error.message}`);
  if (isIncomplete(enrollmentResult) || enrollments.length >= ENROLLMENT_BATCH) {
    gathered.partialSources.add('enrollments');
  }

  const rows = (enrollments ?? []) as Row[];
  gathered.scanned.enrollments = rows.length;
  if (rows.length === 0) return [];

  const slugOf = (row: Row): string | null =>
    row.programs?.slug ?? row.program_slug ?? null;
  const slugs = [...new Set(rows.map(slugOf).filter(Boolean))] as string[];
  const enrollmentIds = rows.map((row) => row.id as string);
  const ownerIds = [
    ...new Set(rows.flatMap((row) => [row.user_id, row.student_id]).filter(Boolean)),
  ] as string[];

  const [typesResult, requirementsResult, documentsResult, profilesResult] =
    (await Promise.all([
      slugs.length
        ? db
            .from('apprentice_document_types')
            .select('program_slug,document_type,name,title,description', { count: 'exact' })
            .in('program_slug', slugs)
            .eq('is_required', true)
        : Promise.resolve({ data: [], count: 0, error: null }),
      readEvidencePages((start, end) => db
        .from('enrollment_requirements')
        .select('id,enrollment_id,requirement_type,status', { count: 'exact' })
        .in('enrollment_id', enrollmentIds)
        .order('id')
        .range(start, end)),
      ownerIds.length
        ? readEvidencePages((start, end) => db
            .from('documents')
            .select(
              'id,user_id,document_type,status,verification_status,verified,verified_at,enrollment_id,requirement_id,metadata,created_at',
              { count: 'exact' },
            )
            .in('user_id', ownerIds)
            .order('created_at', { ascending: false })
            .order('id')
            .range(start, end))
        : Promise.resolve({ data: [], count: 0, error: null }),
      ownerIds.length
        ? db.from('profiles').select('id,role', { count: 'exact' }).in('id', ownerIds)
        : Promise.resolve({ data: [], count: 0, error: null }),
    ])).map(checkedEvidence);

  const typesBySlug = new Map<string, Map<string, { title: string; description: string | null }>>();
  if (typesResult.error) {
    gathered.errors.push(`document types query failed: ${typesResult.error.message}`);
  } else {
    for (const type of (typesResult.data ?? []) as Row[]) {
      if (!typesBySlug.has(type.program_slug)) typesBySlug.set(type.program_slug, new Map());
      typesBySlug.get(type.program_slug)?.set(type.document_type, {
        title: type.name ?? type.title ?? type.document_type,
        description: type.description ?? null,
      });
    }
  }

  const requirementsByEnrollment = new Map<string, Row[]>();
  const enrollmentByRequirementId = new Map<string, string>();
  if (requirementsResult.error) {
    gathered.errors.push(
      `enrollment requirements query failed: ${requirementsResult.error.message}`,
    );
  } else {
    for (const req of (requirementsResult.data ?? []) as Row[]) {
      if (!requirementsByEnrollment.has(req.enrollment_id)) {
        requirementsByEnrollment.set(req.enrollment_id, []);
      }
      requirementsByEnrollment.get(req.enrollment_id)?.push(req);
      enrollmentByRequirementId.set(req.id, req.enrollment_id);
    }
  }

  const enrollmentById = new Map(rows.map((row) => [row.id as string, row]));
  const documentsByEnrollment = new Map<string, Row[]>();
  if (documentsResult.error) {
    gathered.errors.push(`documents query failed: ${documentsResult.error.message}`);
  } else {
    for (const doc of (documentsResult.data ?? []) as Row[]) {
      // Attribute exactly like trigger 20261208191600: explicit link,
      // then requirement link, then upload metadata; owner must match.
      const metadataEnrollment =
        typeof doc.metadata?.enrollment_id === 'string' ? doc.metadata.enrollment_id : null;
      const targetId =
        doc.enrollment_id ??
        (doc.requirement_id ? enrollmentByRequirementId.get(doc.requirement_id) : null) ??
        metadataEnrollment;
      if (!targetId) continue;
      const enrollment = enrollmentById.get(targetId);
      if (!enrollment) continue;
      if (enrollment.user_id !== doc.user_id && enrollment.student_id !== doc.user_id) {
        continue;
      }
      if (!documentsByEnrollment.has(targetId)) documentsByEnrollment.set(targetId, []);
      documentsByEnrollment.get(targetId)?.push(doc);
    }
  }

  const roleByUserId = new Map<string, string>();
  if (profilesResult.error) {
    gathered.errors.push(`profiles query failed: ${profilesResult.error.message}`);
  } else {
    for (const profile of (profilesResult.data ?? []) as Row[]) {
      roleByUserId.set(profile.id, String(profile.role ?? ''));
    }
  }

  return rows.map((row) => {
    const slug = slugOf(row);
    const typeInfo = slug ? typesBySlug.get(slug) : undefined;
    if (typeInfo) gathered.requirementTypeInfo.set(row.id, typeInfo);
    const ownerRole = roleByUserId.get(row.user_id) ?? roleByUserId.get(row.student_id) ?? '';
    return {
      kind: 'enrollment',
      role: ownerRole.toLowerCase().includes('apprentice') ? 'apprentice' : 'learner',
      subjectId: row.id,
      enrollmentId: row.id,
      enrollmentState: row.enrollment_state ?? null,
      status: row.status ?? null,
      revokedAt: row.revoked_at ?? null,
      cancelledAt: row.cancelled_at ?? null,
      // Unknown slug or unread types => unknown facts (advisory, no repair).
      requiredTypes:
        typesResult.error || !slug ? undefined : [...(typeInfo?.keys() ?? [])],
      requirementRows: requirementsResult.error
        ? undefined
        : (requirementsByEnrollment.get(row.id) ?? []).map((req) => ({
            requirementType: req.requirement_type,
            status: req.status,
          })),
      documents: documentsResult.error
        ? undefined
        : (documentsByEnrollment.get(row.id) ?? []).map((doc) => ({
            documentType: doc.document_type,
            state: doc.verification_status ?? doc.status ?? null,
            verified: doc.verified ?? null,
            submittedAt: doc.created_at ?? null,
            verifiedAt: doc.verified_at ?? null,
          })),
      documentsSubmittedAt: row.documents_submitted_at ?? null,
      createdAt: row.created_at ?? null,
    } satisfies EnrollmentFacts;
  });
}

async function gatherHostShops(db: Db, gathered: Gathered, now: Date): Promise<HostShopFacts[]> {
  const staffCutoff = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  const [stuckResult, pendingResult] = await Promise.all([
    db
      .from('partner_applications')
      .select('id,shop_name,contact_email,approval_status,approved_at,created_at', { count: 'exact' })
      .eq('approval_status', 'approved_pending_user')
      .or(excludeFixtures('contact_email'))
      .order('approved_at', { ascending: true, nullsFirst: true })
      .limit(STUCK_HOST_BATCH),
    db
      .from('partner_applications')
      .select('id,shop_name,contact_email,approval_status,approved_at,created_at', { count: 'exact' })
      .eq('approval_status', 'pending')
      .or(excludeFixtures('contact_email'))
      .lt('created_at', staffCutoff)
      .order('created_at', { ascending: true })
      .limit(HOST_SHOP_BATCH - STUCK_HOST_BATCH),
  ]);
  if (stuckResult.error) throw new Error(`host-shop query failed: ${stuckResult.error.message}`);
  if (pendingResult.error) {
    gathered.errors.push(`host-shop pending query failed: ${pendingResult.error.message}`);
  }

  if (
    isIncomplete(stuckResult) ||
    isIncomplete(pendingResult) ||
    (stuckResult.data?.length ?? 0) >= STUCK_HOST_BATCH ||
    (pendingResult.data?.length ?? 0) >= HOST_SHOP_BATCH - STUCK_HOST_BATCH
  ) {
    gathered.partialSources.add('host_shops');
  }
  const rows = [
    ...((stuckResult.data ?? []) as Row[]),
    ...((pendingResult.data ?? []) as Row[]),
  ];
  gathered.scanned.hostShops = rows.length;
  if (rows.length === 0) return [];

  // The application-to-partner link lives on partners.partner_application_id
  // — the canonical direction in the schema. partner_applications has no
  // partner_id column, so resolve each application's partner from there.
  const partnersResult = checkedEvidence(
    await db
      .from('partners')
      .select('id,partner_application_id', { count: 'exact' })
      .in('partner_application_id', rows.map((row) => row.id)),
  );
  if (partnersResult.error) {
    gathered.errors.push(`host-shop partners query failed: ${partnersResult.error.message}`);
  }
  const partnerIdByApplication = new Map<string, string>();
  for (const partner of (partnersResult.data ?? []) as Row[]) {
    if (partner.partner_application_id && partner.id && !partnerIdByApplication.has(partner.partner_application_id)) {
      partnerIdByApplication.set(partner.partner_application_id, partner.id);
    }
  }

  const partnerIds = [...new Set(rows.map((row) => partnerIdByApplication.get(row.id)).filter(Boolean))] as string[];
  const emails = [
    ...new Set(
      rows
        .map((row) => String(row.contact_email ?? '').toLowerCase().trim())
        .filter(Boolean),
    ),
  ];

  const [linksResult, profilesResult] = (await Promise.all([
    partnerIds.length
      ? db
          .from('partner_users')
          .select('partner_id,user_id,status', { count: 'exact' })
          .in('partner_id', partnerIds)
          .eq('status', 'active')
      : Promise.resolve({ data: [], count: 0, error: null }),
    emails.length
      ? db.from('profiles').select('id,email,role', { count: 'exact' }).in('email', emails)
      : Promise.resolve({ data: [], count: 0, error: null }),
  ])).map(checkedEvidence);
  if (linksResult.error) {
    gathered.errors.push(`partner users query failed: ${linksResult.error.message}`);
  }
  if (profilesResult.error) {
    gathered.errors.push(`host-shop profiles query failed: ${profilesResult.error.message}`);
  }

  const linkedByPartner = new Map<string, string>();
  for (const link of (linksResult.data ?? []) as Row[]) {
    if (!linkedByPartner.has(link.partner_id)) linkedByPartner.set(link.partner_id, link.user_id);
  }
  const profileByEmail = new Map<string, Row>();
  for (const profile of (profilesResult.data ?? []) as Row[]) {
    profileByEmail.set(String(profile.email ?? '').toLowerCase().trim(), profile);
  }

  return rows.map((row) => {
    const email = String(row.contact_email ?? '').toLowerCase().trim();
    const partnerId = partnerIdByApplication.get(row.id) ?? null;
    return {
      kind: 'host_shop',
      role: 'host_shop',
      subjectId: row.id,
      applicationId: row.id,
      approvalStatus: row.approval_status ?? null,
      approvedAt: row.approved_at ?? null,
      createdAt: row.created_at ?? null,
      partnerId,
      linkedUserId: linksResult.error
        ? undefined
        : partnerId
          ? (linkedByPartner.get(partnerId) ?? null)
          : null,
      authUserId: profilesResult.error
        ? undefined
        : email
          ? (profileByEmail.get(email)?.id ?? null)
          : null,
    } satisfies HostShopFacts;
  });
}

async function gatherProgramHolders(
  db: Db,
  gathered: Gathered,
  now: Date,
): Promise<ProgramHolderFacts[]> {
  const staffCutoff = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  const select = 'id,user_id,email,status,data,created_at,updated_at';
  // Repairs change holders, not the approved applications. Rotate one stable
  // page per UTC day so a full page of healthy rows cannot starve newer ones.
  const { count, error: countError } = await db
    .from('program_holder_applications')
    .select('id', { count: 'exact', head: true })
    .or(excludeFixtures('email'))
    .eq('status', 'approved');
  if (countError || count == null) {
    throw new Error(`approved holder count failed: ${countError?.message ?? 'unavailable'}`);
  }
  const pageCount = Math.max(1, Math.ceil(count / APPROVED_HOLDER_BATCH));
  const day = Math.floor(now.getTime() / 86_400_000);
  const offset = (day % pageCount) * APPROVED_HOLDER_BATCH;
  const [approvedResult, pendingResult] = await Promise.all([
    db
      .from('program_holder_applications')
      .select(select, { count: 'exact' })
      .or(excludeFixtures('email'))
      .eq('status', 'approved')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + APPROVED_HOLDER_BATCH - 1),
    db
      .from('program_holder_applications')
      .select(select, { count: 'exact' })
      .or(excludeFixtures('email'))
      .eq('status', 'pending')
      .lt('created_at', staffCutoff)
      .order('created_at', { ascending: true })
      .limit(HOLDER_BATCH),
  ]);
  if (approvedResult.error) {
    throw new Error(`program-holder applications query failed: ${approvedResult.error.message}`);
  }
  if (pendingResult.error) {
    gathered.errors.push(
      `program-holder pending query failed: ${pendingResult.error.message}`,
    );
  }

  const approvedRows = approvedResult.data ?? [];
  if (
    offset > 0 ||
    isIncomplete(approvedResult) ||
    isIncomplete(pendingResult) ||
    approvedRows.length !== count ||
    approvedRows.length >= APPROVED_HOLDER_BATCH ||
    (pendingResult.data?.length ?? 0) >= HOLDER_BATCH
  ) {
    gathered.partialSources.add('program_holders');
  }
  const rows = [
    ...(approvedRows as Row[]),
    ...((pendingResult.data ?? []) as Row[]),
  ];
  gathered.scanned.programHolders = rows.length;
  if (rows.length === 0) return [];

  const dataOf = (row: Row): Row =>
    row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data : {};
  const holderIds = [
    ...new Set(rows.map((row) => dataOf(row).program_holder_id).filter(Boolean)),
  ] as string[];
  const userIds = [...new Set(rows.map((row) => row.user_id).filter(Boolean))] as string[];
  const holderSelect =
    'id,user_id,status,approved_at,mou_signed,mou_signed_at,mou_status,mou_terminated,mou_holder_signed_at,updated_at';

  const [byIdResult, byUserResult] = (await Promise.all([
    holderIds.length
      ? db.from('program_holders').select(holderSelect, { count: 'exact' }).in('id', holderIds)
      : Promise.resolve({ data: [], count: 0, error: null }),
    userIds.length
      ? db.from('program_holders').select(holderSelect, { count: 'exact' }).in('user_id', userIds)
      : Promise.resolve({ data: [], count: 0, error: null }),
  ])).map(checkedEvidence);
  const holdersUnread = Boolean(byIdResult.error || byUserResult.error);
  if (byIdResult.error) {
    gathered.errors.push(`program holders query failed: ${byIdResult.error.message}`);
  }
  if (byUserResult.error) {
    gathered.errors.push(`program holders by user query failed: ${byUserResult.error.message}`);
  }

  const holderById = new Map<string, Row>();
  const holdersByUser = new Map<string, Row[]>();
  for (const holder of [
    ...((byIdResult.data ?? []) as Row[]),
    ...((byUserResult.data ?? []) as Row[]),
  ]) {
    holderById.set(holder.id, holder);
    if (holder.user_id) {
      if (!holdersByUser.has(holder.user_id)) holdersByUser.set(holder.user_id, []);
      if (!holdersByUser.get(holder.user_id)?.some((h) => h.id === holder.id)) {
        holdersByUser.get(holder.user_id)?.push(holder);
      }
    }
  }

  return rows.map((row) => {
    const data = dataOf(row);
    const approvedAt =
      typeof data.approved_at === 'string' ? data.approved_at : null;
    let holder: Row | null = null;
    let holderKnown = !holdersUnread;
    if (data.program_holder_id) {
      holder = holderById.get(data.program_holder_id) ?? null;
    } else if (row.user_id) {
      const candidates = holdersByUser.get(row.user_id) ?? [];
      if (candidates.length === 1) holder = candidates[0];
      else if (candidates.length > 1) holderKnown = false; // ambiguous: advisory
    }
    return {
      kind: 'program_holder',
      role: 'program_holder',
      subjectId: row.id,
      applicationId: row.id,
      applicationStatus: row.status ?? null,
      applicationApprovedAt: approvedAt,
      applicationCreatedAt: row.created_at ?? null,
      holderId: holderKnown ? (holder?.id ?? null) : undefined,
      holderStatus: holder?.status ?? null,
      holderApprovedAt: holder?.approved_at ?? null,
      mouHolderSignedAt: holder?.mou_holder_signed_at ?? null,
      mouStatus: holder?.mou_status ?? null,
      mouTerminated: holder?.mou_terminated ?? null,
      mouSigned: holder?.mou_signed ?? null,
      // The Achieve holder's MOU needs its scoped receipt check
      // (holderHasSignedMou); never project it from the timestamp alone.
      mouProjectionSafe: holder ? holder.id !== ACHIEVE_HOLDER_ID : true,
    } satisfies ProgramHolderFacts;
  });
}

const REPAIR_ORDER: Record<SelfRepairIntent['kind'], number> = {
  materialize_requirement_rows: 0,
  complete_requirement_rows: 1,
  verify_requirement_rows: 2,
  stamp_documents_submitted: 3,
  link_host_shop_user: 4,
  project_host_shop_approval: 4,
  project_holder_approval: 5,
  project_holder_mou: 6,
};

async function applyRepair(
  db: Db,
  intent: SelfRepairIntent,
  gathered: Gathered,
  nowIso: string,
): Promise<boolean> {
  switch (intent.kind) {
    case 'materialize_requirement_rows': {
      const typeInfo = gathered.requirementTypeInfo.get(intent.enrollmentId);
      const insertRows = intent.requirementTypes.map((requirementType) => ({
        enrollment_id: intent.enrollmentId,
        requirement_type: requirementType,
        title: typeInfo?.get(requirementType)?.title ?? requirementType,
        description: typeInfo?.get(requirementType)?.description ?? null,
        status: 'pending',
        priority: 'high',
      }));
      const { error } = await db.from('enrollment_requirements').insert(insertRows);
      if (error) throw new Error(`materialize requirements failed: ${error.message}`);
      return true;
    }
    case 'complete_requirement_rows': {
      const { error } = await db
        .from('enrollment_requirements')
        .update({ status: 'completed', updated_at: nowIso })
        .eq('enrollment_id', intent.enrollmentId)
        .in('requirement_type', intent.requirementTypes)
        .eq('status', 'pending');
      if (error) throw new Error(`complete requirements failed: ${error.message}`);
      return true;
    }
    case 'verify_requirement_rows': {
      const { data: current, error: readError } = await readEvidencePages((start, end) => db
        .from('enrollment_requirements')
        .select('id,status,completed_at', { count: 'exact' })
        .eq('enrollment_id', intent.enrollmentId)
        .in('requirement_type', intent.requirementTypes)
        .order('id')
        .range(start, end));
      if (readError) throw new Error(`verify requirements read failed: ${readError.message}`);
      for (const row of (current ?? []) as Row[]) {
        if (['verified', 'not_applicable'].includes(String(row.status).toLowerCase())) continue;
        const { error } = await db
          .from('enrollment_requirements')
          .update({
            status: 'verified',
            completed_at: row.completed_at ?? nowIso,
            updated_at: nowIso,
          })
          .eq('id', row.id)
          .not('status', 'in', '(verified,not_applicable)');
        if (error) throw new Error(`verify requirement failed: ${error.message}`);
      }
      return true;
    }
    case 'stamp_documents_submitted': {
      // Re-check the trigger's guard at write time: rows exist and no
      // gating row is unsatisfied (photo/identity never hold the stamp).
      const { data: current, error: readError } = await readEvidencePages((start, end) => db
        .from('enrollment_requirements')
        .select('id,requirement_type,status', { count: 'exact' })
        .eq('enrollment_id', intent.enrollmentId)
        .order('id')
        .range(start, end));
      if (readError) throw new Error(`stamp re-check failed: ${readError.message}`);
      const rows = (current ?? []) as Row[];
      const gatingUnsatisfied = rows.some(
        (row) =>
          !NON_GATING_REQUIREMENT_TYPES.has(row.requirement_type) &&
          !['verified', 'not_applicable'].includes(String(row.status).toLowerCase()),
      );
      if (rows.length === 0 || gatingUnsatisfied) return false;
      const { data: updated, error } = await db
        .from('program_enrollments')
        .update({ documents_submitted_at: nowIso })
        .eq('id', intent.enrollmentId)
        .is('documents_submitted_at', null)
        .select('id');
      if (error) throw new Error(`stamp documents_submitted_at failed: ${error.message}`);
      return (updated?.length ?? 0) > 0;
    }
    case 'link_host_shop_user': {
      const { error: linkError } = await db.from('partner_users').upsert(
        {
          partner_id: intent.partnerId,
          user_id: intent.userId,
          role: 'partner_admin',
          status: 'active',
          activated_at: nowIso,
        },
        { onConflict: 'partner_id,user_id' },
      );
      if (linkError) throw new Error(`link host-shop user failed: ${linkError.message}`);
      // Mirror the phase-2 approval's profile projection, but never
      // demote a privileged account to partner_admin.
      const { data: profile } = await db
        .from('profiles')
        .select('id,role')
        .eq('id', intent.userId)
        .maybeSingle();
      const privileged = ['admin', 'super_admin', 'staff', 'org_admin'].includes(
        String(profile?.role ?? ''),
      );
      if (profile && !privileged && profile.role !== 'partner_admin') {
        await db
          .from('profiles')
          .update({ role: 'partner_admin', updated_at: nowIso })
          .eq('id', intent.userId);
      }
      return applyRepair(
        db,
        { kind: 'project_host_shop_approval', applicationId: intent.applicationId },
        gathered,
        nowIso,
      );
    }
    case 'project_host_shop_approval': {
      const { data: updated, error } = await db
        .from('partner_applications')
        .update({ approval_status: 'approved', updated_at: nowIso })
        .eq('id', intent.applicationId)
        .eq('approval_status', 'approved_pending_user')
        .select('id');
      if (error) throw new Error(`project host-shop approval failed: ${error.message}`);
      return (updated?.length ?? 0) > 0;
    }
    case 'project_holder_approval': {
      const { data: holder, error: readError } = await db
        .from('program_holders')
        .select('id,status,approved_at,mou_status,mou_terminated,mou_holder_signed_at')
        .eq('id', intent.holderId)
        .maybeSingle();
      if (readError) throw new Error(`holder approval read failed: ${readError.message}`);
      if (!holder || isClosedHolderMou(holder.mou_status, holder.mou_terminated)) return false;
      if ((holder.mou_holder_signed_at ?? null) !== intent.signedAt) return false;
      const alreadyProjected =
        ['approved', 'active', 'approved_pending_mou'].includes(
          String(holder.status ?? ''),
        ) && Boolean(holder.approved_at);
      if (alreadyProjected) return true;
      let update = db
        .from('program_holders')
        .update({
          status: intent.toStatus,
          approved_at: holder.approved_at ?? intent.approvedAt,
          updated_at: nowIso,
        })
        .eq('id', intent.holderId)
        .is('mou_terminated', holder.mou_terminated ?? null);
      update = holder.mou_status == null
        ? update.is('mou_status', null)
        : update.eq('mou_status', holder.mou_status);
      update = intent.signedAt === null
        ? update.is('mou_holder_signed_at', null)
        : update.eq('mou_holder_signed_at', intent.signedAt);
      update =
        intent.fromStatus === null
          ? update.is('status', null)
          : update.eq('status', intent.fromStatus);
      const { data: updated, error } = await update.select('id');
      if (error) throw new Error(`project holder approval failed: ${error.message}`);
      return (updated?.length ?? 0) > 0;
    }
    case 'project_holder_mou': {
      const { data: holder, error: readError } = await db
        .from('program_holders')
        .select('id,status,mou_signed,mou_signed_at,mou_status,mou_terminated,mou_holder_signed_at')
        .eq('id', intent.holderId)
        .maybeSingle();
      if (readError) throw new Error(`holder MOU read failed: ${readError.message}`);
      if (!holder || holder.mou_holder_signed_at !== intent.signedAt) return false;
      if (isClosedHolderMou(holder.mou_status, holder.mou_terminated)) return false;
      const countersigned = ['fully_executed', 'countersigned'].includes(
        String(holder.mou_status ?? ''),
      );
      if (holder.mou_signed === true && (countersigned || holder.mou_status === 'signed')) {
        return true;
      }
      const activate = intent.activate && holder.status === 'approved_pending_mou';
      let update = db
        .from('program_holders')
        .update({
          mou_signed: true,
          mou_status: countersigned ? holder.mou_status : 'signed',
          mou_signed_at: holder.mou_signed_at ?? intent.signedAt,
          ...(activate ? { status: 'active' } : {}),
          updated_at: nowIso,
        })
        .eq('id', intent.holderId)
        .eq('mou_holder_signed_at', intent.signedAt)
        .is('mou_terminated', holder.mou_terminated ?? null);
      update = holder.mou_status == null
        ? update.is('mou_status', null)
        : update.eq('mou_status', holder.mou_status);
      if (activate) update = update.eq('status', 'approved_pending_mou');
      const { data: updated, error } = await update.select('id');
      if (error) throw new Error(`project holder MOU failed: ${error.message}`);
      return (updated?.length ?? 0) > 0;
    }
  }
}

async function surfaceSnags(
  db: Db,
  remaining: ApplicationSnag[],
  repaired: ApplicationSnag[],
  now: Date,
  startedAt: number,
): Promise<{ alertSent: boolean; alertDeduped: boolean; classes: ReturnType<typeof aggregateSnagClasses> }> {
  const classes = aggregateSnagClasses(remaining);
  const durationMs = Math.max(0, Date.now() - startedAt);

  // PARIS: one aggregate observation per blocker+owner class.
  for (const item of classes) {
    await recordParisObservation({
      operation: `application-snags:${item.blocker}`,
      kind: 'workflow',
      status: item.owner === 'system' && item.blocker === 'unknown_facts' ? 'advisory' : 'blocked',
      durationMs,
      correlationId: item.dedupeKey,
      error: new Error(
        `${item.count} ${item.owner}-owned application snag(s): ${item.blocker}. ${item.nextStep}`,
      ),
    });
  }
  // Repaired system divergence is recorded too — it should never have
  // existed, and PARIS owns the root cause.
  const repairedByBlocker = new Map<string, number>();
  for (const item of repaired) {
    repairedByBlocker.set(item.blocker, (repairedByBlocker.get(item.blocker) ?? 0) + 1);
  }
  for (const [blocker, count] of repairedByBlocker) {
    await recordParisObservation({
      operation: `application-snags:${blocker}:repaired`,
      kind: 'workflow',
      status: 'completed',
      durationMs,
      correlationId: `application-snags:${blocker}:system`,
      error: new Error(`${count} system divergence(s) repaired in-run: ${blocker}`),
    });
  }

  if (classes.length === 0) return { alertSent: false, alertDeduped: false, classes };

  // One deduped staff alert per day, naming blocker + owner per class.
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const { data: existingAlert } = await db
    .from('notification_outbox')
    .select('id')
    .eq('template_key', 'admin_alert')
    .eq('template_data->>alert_type', ALERT_TYPE)
    .gte('created_at', dayStart.toISOString())
    .limit(1);
  if (existingAlert && existingAlert.length > 0) {
    return { alertSent: false, alertDeduped: true, classes };
  }

  const details = classes
    .map(
      (item) =>
        `- ${item.blocker} (owner: ${item.owner}) x${item.count}` +
        `${item.oldestAgeHours !== null ? `, oldest ${Math.round(item.oldestAgeHours)}h` : ''}` +
        ` — ${item.nextStep}`,
    )
    .join('\n');
  const total = classes.reduce((sum, item) => sum + item.count, 0);

  const { error: outboxError } = await db.from('notification_outbox').insert({
    to_email: ADMIN_EMAIL,
    template_key: 'admin_alert',
    template_data: {
      alert_type: ALERT_TYPE,
      message: `${total} application snag(s) need attention across ${classes.length} blocker class(es). System divergence is repaired automatically; these need their named owner.`,
      details,
      action_url: `${process.env.NEXT_PUBLIC_ADMIN_URL?.replace(/\/+$/, '') || 'https://admin.elevateforhumanity.org'}/operations`,
      action_label: 'Review Application Snags',
    },
    status: 'queued',
    scheduled_for: now.toISOString(),
  });
  if (outboxError) {
    logger.error('[application-snags] staff alert insert failed', outboxError);
    return { alertSent: false, alertDeduped: false, classes };
  }

  const { data: admins } = await db
    .from('profiles')
    .select('id')
    .in('role', ['admin', 'super_admin']);
  if (admins && admins.length > 0) {
    await db.from('notifications').insert(
      admins.map((admin: Row) => ({
        user_id: admin.id,
        type: 'alert',
        title: ALERT_TYPE,
        message: `${total} application snag(s) need attention — see the alert email for blocker and owner per class.`,
        action_url: '/operations',
        action_label: 'Review',
        metadata: { alert_type: 'application_snags', count: total },
        read: false,
        created_at: now.toISOString(),
      })),
    );
  }
  return { alertSent: true, alertDeduped: false, classes };
}

async function handler(request: NextRequest) {
  const startedAt = Date.now();
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let db: Db;
  try {
    db = await requireAdminClient();
  } catch (error) {
    logger.error('[application-snags] database unavailable', error);
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const now = new Date();
  const gathered: Gathered = {
    facts: [],
    partialSources: new Set(),
    scanned: { enrollments: 0, hostShops: 0, programHolders: 0 },
    requirementTypeInfo: new Map(),
    errors: [],
  };

  // Each source is isolated: one unreadable source becomes an advisory
  // unknown-facts surface, never a failed run for the other roles.
  const sources: Array<[Source, () => Promise<SnagFacts[]>]> = [
    ['enrollments', () => gatherEnrollments(db, gathered)],
    ['host_shops', () => gatherHostShops(db, gathered, now)],
    ['program_holders', () => gatherProgramHolders(db, gathered, now)],
  ];
  const verifiedFacts: SnagFacts[] = [];
  const completeRoles: string[] = [];
  for (const [name, gather] of sources) {
    try {
      const priorErrors = gathered.errors.length;
      const facts = await gather();
      gathered.facts.push(...facts);
      if (gathered.errors.length === priorErrors) {
        verifiedFacts.push(...facts);
        if (!gathered.partialSources.has(name)) completeRoles.push(...sourceRoles[name]);
      }
    } catch (error) {
      gathered.errors.push(`${name}: ${errorMessage(error)}`);
      await recordParisObservation({
        operation: 'application-snags:source_unavailable',
        kind: 'workflow',
        status: 'advisory',
        durationMs: Math.max(0, Date.now() - startedAt),
        correlationId: `application-snags:source_unavailable:${name}`,
        error,
      });
    }
  }

  const snags = classifySnags(gathered.facts, now);
  const summary = summarizeSnags(snags);

  const repairable = snags
    .filter((item) => item.selfRepair)
    .sort(
      (a, b) =>
        REPAIR_ORDER[(a.selfRepair as SelfRepairIntent).kind] -
        REPAIR_ORDER[(b.selfRepair as SelfRepairIntent).kind],
    );
  const repaired: ApplicationSnag[] = [];
  const repairedKeys = new Set<string>();
  for (const item of repairable) {
    try {
      const applied = await applyRepair(
        db,
        item.selfRepair as SelfRepairIntent,
        gathered,
        now.toISOString(),
      );
      if (applied) {
        repaired.push(item);
        repairedKeys.add(item.dedupeKey);
      }
    } catch (error) {
      gathered.errors.push(`repair ${item.blocker}: ${errorMessage(error)}`);
      logger.error(
        '[application-snags] repair failed',
        error instanceof Error ? error : new Error(errorMessage(error)),
        { blocker: item.blocker },
      );
    }
  }

  const remaining = snags.filter((item) => !repairedKeys.has(item.dedupeKey));

  // Slice 2: persist the open-snag set for the staff list. A store failure
  // (e.g. table not yet migrated) must not fail the reconcile itself.
  let snagStoreSynced = false;
  try {
    // An unread or ambiguous subject cannot clear a prior staff task. On a
    // bounded page, resolve only subjects whose facts we actually verified.
    const protectedSubjects = remaining
      .filter(item => item.blocker === 'unknown_facts')
      .flatMap(({ role, subjectId }) => {
        // An unread enrollment may have switched roles since the prior scan.
        const roles = sourceRoles.enrollments.includes(role) ? sourceRoles.enrollments : [role];
        return roles.map(role => ({ role, subjectId }));
      });
    const unknown = new Set(protectedSubjects.map(item => `${item.role}:${item.subjectId}`));
    const completeScan = gathered.errors.length === 0 && gathered.partialSources.size === 0;
    // Avoid recursively instantiating Supabase's generic filters against the
    // store's fluent builder interface at this service-client boundary.
    const store = db as unknown as SnagStoreClient;
    await syncApplicationSnags(store, remaining, now, {
      resolveMissing: completeScan,
      completeRoles,
      protectedSubjects,
      scannedSubjects: verifiedFacts
        .filter(item => !unknown.has(`${item.role}:${item.subjectId}`))
        .map(({ role, subjectId }) => ({ role, subjectId })),
    });
    snagStoreSynced = true;
  } catch (error) {
    logger.error(
      '[application-snags] snag store sync failed',
      error instanceof Error ? error : new Error(errorMessage(error)),
    );
  }
  const { alertSent, alertDeduped, classes } = await surfaceSnags(
    db,
    remaining,
    repaired,
    now,
    startedAt,
  );

  const repairedByBlocker: Record<string, number> = {};
  for (const item of repaired) {
    repairedByBlocker[item.blocker] = (repairedByBlocker[item.blocker] ?? 0) + 1;
  }

  logger.info('[application-snags] reconcile complete', {
    scanned: gathered.scanned,
    snags: summary.total,
    repaired: repaired.length,
    surfacedClasses: classes.length,
    alertSent,
    errors: gathered.errors.length,
  });

  return NextResponse.json({
    success: gathered.errors.length === 0,
    scanned: {
      ...gathered.scanned,
      total:
        gathered.scanned.enrollments +
        gathered.scanned.hostShops +
        gathered.scanned.programHolders,
    },
    summary,
    repaired: { count: repaired.length, byBlocker: repairedByBlocker },
    surfaced: classes,
    alertSent,
    alertDeduped,
    snagStoreSynced,
    errors: gathered.errors,
  });
}

export const GET = withRuntime(
  withApiAudit('/api/cron/application-snags-reconcile', handler),
);
export const POST = withRuntime(
  withApiAudit('/api/cron/application-snags-reconcile', handler),
);
