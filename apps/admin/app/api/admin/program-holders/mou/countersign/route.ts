import { deliverInternalEmail, escapeMailValue } from '@/lib/email/send-internal';
import { NextRequest } from 'next/server';
import { internalFetch } from '@/lib/api/internal-fetch';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { holderCountersignFields, holderHasSignedMou, holderMouCountersigned, holderMouReviewIdentity, saveHolderCountersignature } from '@/lib/program-holder/mou-signatures';
import { withAuth } from '@/lib/with-auth';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const _POST = withAuth(
  async (req: NextRequest, context) => {
    const rateLimited = await applyRateLimit(req, 'strict');
    if (rateLimited) return rateLimited;
    const { user } = context;
    const body = await req.json();
    const { programHolderId, name, signatureDataUrl, reviewedAgreement } = body || {};

    if (typeof programHolderId !== 'string' || typeof name !== 'string' || !name.trim() || typeof signatureDataUrl !== 'string') {
      return new Response('Missing required fields', { status: 400 });
    }

    const matches = signatureDataUrl.match(/^data:image\/png;base64,(.+)$/);
    if (!matches) {
      return new Response('Invalid signature format', { status: 400 });
    }

    const buffer = Buffer.from(matches[1], 'base64');
    const serviceClient = await requireAdminClient();
    if (!serviceClient) return new Response('Service unavailable', { status: 503 });

    const { data: holder, error: holderError } = await serviceClient
      .from('program_holders')
      .select(holderCountersignFields)
      .eq('id', programHolderId)
      .maybeSingle();

    if (holderError) return new Response('Agreement unavailable', { status: 503 });
    if (!holder) return new Response('Program holder not found', { status: 404 });
    if (holderMouCountersigned(holder)) return new Response('Agreement already countersigned', { status: 409 });
    if (!holderHasSignedMou(holder)) return new Response('Holder signature required', { status: 409 });

    if (typeof reviewedAgreement !== 'string' || reviewedAgreement !== holderMouReviewIdentity(holder)) {
      return new Response('Review the current holder agreement before countersigning.', { status: 409 });
    }

    const path = `program_holders/${programHolderId}/admin_signature_${crypto.randomUUID()}.png`;
    const { error: uploadError } = await serviceClient.storage
      .from('agreements')
      .upload(path, buffer, { contentType: 'image/png', upsert: false });

    if (uploadError) {
      logger.error('Upload error:', uploadError);
      return new Response('Failed to upload signature', { status: 500 });
    }

    const { data: updated, error } = await saveHolderCountersignature(serviceClient, holder, {
      name: name.trim(), path,
    });
    if (error || !updated) {
      // A transport failure may follow a committed write. Keep a referenced
      // file, and only remove this request's unique upload after a confirmed read.
      const { data: current, error: readError } = await serviceClient.from('program_holders')
        .select('mou_admin_sig_url').eq('id', programHolderId).maybeSingle();
      if (!readError && current?.mou_admin_sig_url !== path) {
        await serviceClient.storage.from('agreements').remove([path]);
      }
      if (error) logger.error('Update error:', error);
      return new Response(error ? 'Countersignature could not be confirmed' : 'Agreement changed. Reload before countersigning.',
        { status: error ? 503 : 409 });
    }

    const archiveEmail = process.env.MOU_ARCHIVE_EMAIL;
    if (archiveEmail) {
      try {
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
        await deliverInternalEmail({
            to: archiveEmail,
            subject: `MOU Fully Executed: ${updated.name}`,
            html: `<p>MOU for program holder <strong>${escapeMailValue(updated.name)}</strong> has been fully executed.</p>
              <p>Holder signed by: ${escapeMailValue(updated.mou_holder_name)} on ${escapeMailValue(updated.mou_holder_signed_at)}</p>
              <p>Admin signed by: ${escapeMailValue(updated.mou_admin_name)} on ${escapeMailValue(updated.mou_admin_signed_at)}</p>
              <p>Payout share: ${escapeMailValue(updated.payout_share)}%</p>`,
          });
      } catch (emailErr) {
        logger.error(
          'Failed to send MOU archive email:',
          emailErr instanceof Error ? emailErr : new Error(String(emailErr)),
        );
      }
    }

    await logAdminAudit({
      action: AdminAction.MOU_COUNTERSIGNED,
      actorId: user.id,
      entityType: 'program_holders',
      entityId: programHolderId,
      metadata: { holder_name: updated.name },
      req,
    });

    return Response.json(updated);
  },
  { roles: ['admin'] },
);

export const POST = withApiAudit('/api/admin/program-holders/mou/countersign', _POST);
