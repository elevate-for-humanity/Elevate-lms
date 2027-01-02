import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/tenants/[id]/clone
 * Creates a new tenant carrying the source tenant's configuration (type,
 * compliance flags, license fields, settings) with a fresh unique slug and
 * settings.cloned_from pointing at the source. People, enrollments and site
 * content are NOT copied — the clone starts empty, like a new provisioning.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

  const { data: source, error: fetchError } = await db
    .from('tenants')
    .select('id, name, slug, status, active, type, is_platform_owner, parent_tenant_id, compliance_ferpa, compliance_hipaa, compliance_wioa, license_expires_at, license_status, settings')
    .eq('id', id)
    .maybeSingle();

  if (fetchError || !source) {
    if (fetchError) logger.error('[tenant-clone] source fetch failed', undefined, { id, detail: fetchError.message });
    return NextResponse.json({ error: 'Tenant not found.' }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const requestedSlug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '') : '';
  const requestedName = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : null;

  const baseSlug = requestedSlug || `${source.slug}-copy`;
  let slug = baseSlug;
  for (let attempt = 2; attempt <= 50; attempt++) {
    const { data: existing } = await db.from('tenants').select('id').eq('slug', slug).maybeSingle();
    if (!existing) break;
    slug = `${baseSlug}-${attempt}`;
    if (attempt === 50) return NextResponse.json({ error: 'Could not allocate a unique slug for the clone.' }, { status: 409 });
  }

  const sourceSettings =
    source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings)
      ? (source.settings as Record<string, unknown>)
      : {};

  const { data: created, error: insertError } = await db
    .from('tenants')
    .insert({
      name: requestedName || `${source.name} (Copy)`,
      slug,
      status: source.status ?? 'active',
      active: source.active ?? false,
      type: source.type,
      is_platform_owner: false,
      parent_tenant_id: source.parent_tenant_id ?? null,
      compliance_ferpa: source.compliance_ferpa,
      compliance_hipaa: source.compliance_hipaa,
      compliance_wioa: source.compliance_wioa,
      license_expires_at: source.license_expires_at,
      license_status: source.license_status,
      settings: { ...sourceSettings, cloned_from: source.id },
    })
    .select('id, name, slug, status, active, type')
    .single();

  if (insertError || !created) {
    logger.error('[tenant-clone] insert failed', undefined, { id, detail: insertError?.message });
    return NextResponse.json({ error: 'Failed to clone tenant.' }, { status: 500 });
  }

  await logAdminAudit({
    action: AdminAction.TENANT_CLONED,
    actorId: auth.id,
    entityType: 'tenants',
    entityId: created.id,
    metadata: { cloned_from: source.id, slug: created.slug },
    req: request,
  }).catch((e) => logger.warn('[tenant-clone] Audit log failed', e));

  return NextResponse.json({ success: true, tenant: created });
}
