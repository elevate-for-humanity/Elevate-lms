import { NextRequest, NextResponse } from 'next/server';
import { resolveHostShopAdminPreview } from '@/lib/admin/host-shop-preview';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolveApprenticeshipRuntimeContext } from '@/lib/apprenticeship/runtime-context';
import {
  canOwnerRecordService,
  validPracticalServiceDate,
} from '@/lib/apprenticeship/practical-service-policy.mjs';
import { practicalServiceProgress } from '@/lib/apprenticeship/practical-service-progress.mjs';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
async function context() {
  const auth = await createClient();
  const verifiedSession = await getVerifiedUser(auth);
  const sessionUser = verifiedSession.user;
  const handoff = await resolveHostShopAdminPreview();
  const preview = handoff && (!sessionUser || sessionUser.id === handoff.actorId) ? handoff : null;
  const user = sessionUser || (preview ? { id: preview.actorId } : null);
  if (!user) return null;
  const db = await requireAdminClient();
  const { data: members } = await db
    .from('partner_users')
    .select('partner_id,role,status')
    .eq('user_id', user.id)
    .eq('status', 'active');
  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  return {
    user,
    db,
    previewPartnerId: preview?.partnerId || null,
    members: members || [],
    admin: ['admin', 'super_admin'].includes(profile?.role || ''),
  };
}
async function authorize(
  ctx: NonNullable<Awaited<ReturnType<typeof context>>>,
  enrollmentId: string,
) {
  const runtime = await resolveApprenticeshipRuntimeContext(ctx.db, {
    enrollmentId,
    requireRegisteredStandard: false,
  });
  if (
    !runtime?.placement ||
    !['active', 'enrolled', 'in_progress', 'confirmed'].includes(runtime.enrollment.status)
  )
    return null;
  const { data: shop } = await ctx.db
    .from('shops')
    .select('partner_id,owner_id,active')
    .eq('id', runtime.placement.shop_id)
    .maybeSingle();
  const allowed =
    shop?.owner_id === ctx.user.id ||
    ctx.admin ||
    ctx.members.some(
      (m: any) =>
        m.partner_id === shop?.partner_id &&
        ['owner', 'partner_admin', 'admin', 'supervisor', 'mentor', 'manager'].includes(m.role),
    );
  if (
    !allowed ||
    !shop?.active ||
    (ctx.previewPartnerId && shop.partner_id !== ctx.previewPartnerId)
  )
    return null;
  (runtime as any).canRecord =
    !ctx.previewPartnerId &&
    canOwnerRecordService({
      userId: ctx.user.id,
      studentId: runtime.studentId,
      shop,
      members: ctx.members,
      supervisorId: runtime.placement.supervisor_user_id,
    });
  return runtime;
}
export async function GET(req: NextRequest) {
  const ctx = await context();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('enrollmentId') || '';
  const runtime = await authorize(ctx, id);
  if (!runtime)
    return NextResponse.json({ error: 'Not authorized for enrollment' }, { status: 403 });
  const [
    { data, error },
    { data: requirements, error: requirementError },
    { data: progressRows, error: progressError },
  ] = await Promise.all([
    ctx.db
      .from('host_shop_practical_service_entries')
      .select('id,competency_id,service_name,performed_on,subject_type,mentor_notes,verified_at')
      .eq('enrollment_id', id)
      .is('voided_at', null)
      .order('performed_on', { ascending: false })
      .limit(500),
    ctx.db
      .from('apprenticeship_practical_service_requirements')
      .select(
        'id,lesson_id,service_name,exercise_title,instructions,required_count,allowed_subject_types,counts_for_completion,authority',
      )
      .eq('program_slug', runtime.programSlug)
      .order('exercise_title'),
    ctx.db
      .from('host_shop_practical_service_progress')
      .select('service_name,recorded_count,last_verified_at')
      .eq('enrollment_id', id),
  ]);
  if (error || requirementError || progressError)
    return NextResponse.json(
      { error: (error || requirementError || progressError)?.message },
      { status: 500 },
    );
  return NextResponse.json({
    entries: data || [],
    serviceCounts: progressRows || [],
    canRecord: (runtime as any).canRecord,
    practice: practicalServiceProgress(requirements || [], progressRows || []),
  });
}
async function saveService(req: NextRequest, editing: boolean) {
  const ctx = await context();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.previewPartnerId)
    return NextResponse.json(
      {
        error:
          'Administrator previews are read-only. The Host Shop owner records progress from their own account.',
      },
      { status: 403 },
    );
  const body = await req.json().catch(() => null);
  const enrollmentId = String(body?.enrollmentId || '');
  const runtime = await authorize(ctx, enrollmentId);
  if (!runtime)
    return NextResponse.json({ error: 'Not authorized for enrollment' }, { status: 403 });
  if (!(runtime as any).canRecord)
    return NextResponse.json(
      {
        error:
          'Only the Host Shop owner or assigned supervisor may record a service; students have read-only progress.',
      },
      { status: 403 },
    );
  // Ordinary service logs are independent of formal Appendix A sign-offs.
  const competency = body?.competencyId
    ? runtime.contract?.standard.competencies.find((c) => c.id === body.competencyId)
    : null;
  if (body?.competencyId && !competency)
    return NextResponse.json({ error: 'Unknown competency' }, { status: 400 });
  const serviceName = String(body?.serviceName || '')
    .trim()
    .slice(0, 120);
  const subjectType = String(body?.subjectType || '');
  const performedOn = String(body?.performedOn || '');
  if (
    !serviceName ||
    !['patron', 'mannequin', 'student'].includes(subjectType) ||
    !validPracticalServiceDate(performedOn)
  )
    return NextResponse.json(
      { error: 'Valid service, subject and past/current date required' },
      { status: 400 },
    );
  if (editing) {
    const entryId = String(body?.entryId || '');
    if (!/^[0-9a-f-]{36}$/i.test(entryId))
      return NextResponse.json({ error: 'Valid entry required' }, { status: 400 });
    const { data: existing, error: readError } = await ctx.db
      .from('host_shop_practical_service_entries')
      .select('id,service_name,performed_on,subject_type,mentor_notes')
      .eq('id', entryId).eq('enrollment_id', enrollmentId)
      .eq('shop_id', runtime.placement.shop_id)
      .eq('placement_id', runtime.placement.id)
      .is('voided_at', null).maybeSingle();
    if (readError) return NextResponse.json({ error: 'Unable to load entry' }, { status: 500 });
    if (!existing) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    const changes = {
      service_name: serviceName, performed_on: performedOn, subject_type: subjectType,
      mentor_notes: String(body?.notes || '').slice(0, 1000),
    };
    // Preserve the previous observation before changing it; never invent service counts.
    const { error: auditError } = await ctx.db.from('audit_logs').insert({
      action: 'host_shop_practical_edit_requested', actor_id: ctx.user.id,
      target_type: 'host_shop_practical_service_entries', target_id: entryId,
      before_state: existing, after_state: changes,
      metadata: { enrollmentId, shopId: runtime.placement.shop_id },
    });
    if (auditError) return NextResponse.json({ error: 'Unable to preserve edit history' }, { status: 500 });
    const { data: updated, error: updateError } = await ctx.db
      .from('host_shop_practical_service_entries').update(changes)
      .eq('id', entryId).eq('enrollment_id', enrollmentId)
      .eq('shop_id', runtime.placement.shop_id).eq('placement_id', runtime.placement.id)
      .is('voided_at', null).select('id').maybeSingle();
    if (updateError) return NextResponse.json({ error: 'Unable to update service' }, { status: 500 });
    if (!updated) return NextResponse.json({ error: 'Entry changed; refresh before editing' }, { status: 409 });
    return NextResponse.json({ ok: true, id: updated.id });
  }
  const { data, error } = await ctx.db
    .from('host_shop_practical_service_entries')
    .insert({
      enrollment_id: enrollmentId,
      placement_id: runtime.placement.id,
      shop_id: runtime.placement.shop_id,
      student_id: runtime.placement.student_id,
      competency_id: competency?.id || null,
      service_name: serviceName,
      performed_on: performedOn,
      subject_type: subjectType,
      mentor_user_id: ctx.user.id,
      mentor_notes: String(body?.notes || '').slice(0, 1000),
    })
    .select('id')
    .single();
  return error
    ? NextResponse.json({ error: error.message }, { status: 500 })
    : NextResponse.json({ ok: true, id: data.id }, { status: 201 });
}

export async function POST(req: NextRequest) { return saveService(req, false); }
export async function PATCH(req: NextRequest) { return saveService(req, true); }
