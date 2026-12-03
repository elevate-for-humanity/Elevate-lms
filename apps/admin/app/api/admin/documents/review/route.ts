import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { getAdminDocumentUrl } from '@/lib/admin/document-access';
import { sendEmail } from '@/lib/email';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;
    const auth = await apiRequireAdmin(request);
    if (auth.error) return auth.error;

    const db = await requireAdminClient();

    const { documentId, action, rejectionReason } = await request.json();

    if (!documentId || !['approve', 'reject'].includes(action)) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (action === 'reject' && !String(rejectionReason || '').trim()) {
      return NextResponse.json({ error: 'A rejection reason is required' }, { status: 400 });
    }

    // Approving requires a stored file the reviewer can actually open.
    // Rejecting does not: a record with no file (e.g. an 'unknown' row whose
    // upload never landed) still needs a disposition, and the rejection
    // reason records why it was cleared.
    if (action === 'approve') {
      const file = await getAdminDocumentUrl({
        adminId: auth.id,
        documentId,
        context: 'review_preflight',
      });
      if (!file) {
        return NextResponse.json(
          { error: 'The stored file is unavailable for review.' },
          { status: 409 },
        );
      }
    }

    const status = action === 'approve' ? 'approved' : 'rejected';
    const { data: updatedDoc, error: updateError } = await db.rpc('review_document_with_audit', {
      p_document_id: documentId,
      p_action: action,
      p_actor_id: auth.id,
      p_rejection_reason: action === 'reject' ? String(rejectionReason).trim() : null,
    });

    if (updateError) {
      return NextResponse.json(
        { error: 'Failed to update document', code: updateError.code ?? 'DOCUMENT_UPDATE_FAILED' },
        { status: 500 },
      );
    }

    // Fetch document record
    const { data: document } = await db
      .from('documents')
      .select('*')
      .eq('id', documentId)
      .maybeSingle();

    if (!document) {
      return NextResponse.json({ success: true, document: updatedDoc });
    }

    // Hydrate profile separately (documents.user_id has no FK to profiles)
    const { data: docUserProfile } = document.user_id
      ? await db
          .from('profiles')
          .select('id, full_name, email')
          .eq('id', document.user_id)
          .maybeSingle()
      : { data: null };
    const userProfile = docUserProfile as any;
    const studentUserId = document.user_id;
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;

    // The authoritative audit row was committed atomically by review_document_with_audit.
    // Legacy telemetry must never turn a successful review into a false failure.
    try {
      await logAdminAudit({
        action: AdminAction.DOCUMENT_REVIEWED,
        actorId: auth.id,
        entityType: 'documents',
        entityId: documentId,
        metadata: {
          decision: action,
          file_name: document.file_name,
          student_user_id: studentUserId,
        },
        req: request,
      });
    } catch {
      // Non-fatal: the transactional audit above is the compliance record.
    }

    if (userProfile?.email) {
      try {
        await sendEmail({
          to: userProfile.email,
          subject: `Document ${status === 'approved' ? 'Approved' : 'Rejected'} - ${document.file_name}`,
          html: `
            <h2>Document Review Update</h2>
            <p>Your document <strong>${document.file_name}</strong> has been ${status}.</p>
            ${status === 'rejected' ? `<p><strong>Reason:</strong> ${rejectionReason}</p>` : ''}
            <p>Login to view details: <a href="${siteUrl}/lms/documents">View Documents</a></p>
          `,
        });
      } catch {
        // Notification delivery is best-effort and must not roll back or mask review success.
      }
    }

    // Check if this approval completes employer onboarding
    let employerActivated = false;
    if (action === 'approve' && studentUserId) {
      try {
        const { data: ownerProfile } = await db
          .from('profiles')
          .select('role')
          .eq('id', studentUserId)
          .maybeSingle();

        if (db && ownerProfile?.role === 'employer') {
          const { tryAutoActivate } = await import('@/lib/employer/check-onboarding-complete');
          employerActivated = await tryAutoActivate(db, studentUserId);
        }
      } catch {
        // Non-fatal
      }
    }

    return NextResponse.json({ success: true, document, employerActivated });
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/admin/documents/review', _POST, { critical: true });
