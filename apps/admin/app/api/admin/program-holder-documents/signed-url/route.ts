import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { writeAdminAuditEvent, AuditActions } from '@/lib/audit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { API_ADMIN_ROLES } from '@/lib/rbac/role-matrix';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/program-holder-documents/signed-url
 * Body: { filePath: string }
 *
 * Generates a 1-hour signed URL for a file in the program_holder_documents
 * private storage bucket. Admin-only. Audited.
 */
export async function POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !API_ADMIN_ROLES.includes(profile.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { filePath } = await req.json();
  if (!filePath || typeof filePath !== 'string') {
    return NextResponse.json({ error: 'filePath is required' }, { status: 400 });
  }

  // Look up document record for audit
  const { data: doc } = await db
    .from('program_holder_documents')
    .select('id, user_id, storage_bucket, document_type')
    .eq('file_url', filePath)
    .maybeSingle();

  const holderVideo = doc?.storage_bucket === 'videos' && doc.document_type === 'student_video' &&
    /^program-holders\/[a-f0-9-]{36}\/student_video\/[a-f0-9-]{36}\.mp4$/i.test(filePath);
  if (!doc || (!['documents', 'provider-documents', 'program-holder-documents', 'program_holder_documents'].includes(doc.storage_bucket || 'documents') && !holderVideo)) return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  const { data, error } = await db.storage
    .from(doc.storage_bucket || 'documents')
    .createSignedUrl(filePath, 3600);

  if (error || !data?.signedUrl) {
    logger.error('[signed-url] storage.createSignedUrl failed:', error);
    return NextResponse.json({ error: 'Could not generate URL' }, { status: 500 });
  }

  // Audit the access
  if (doc?.id) {
    await writeAdminAuditEvent(supabase, {
      action: AuditActions.PROGRAM_HOLDER_DOC_REVIEWED,
      target_type: 'program_holder_document',
      target_id: doc.id,
      metadata: { action: 'url_issued', owner_user_id: doc.user_id },
    }).catch(() => {});
  }

  return NextResponse.json({ url: data.signedUrl }, { headers: { 'Cache-Control': 'private, no-store' } });
}
