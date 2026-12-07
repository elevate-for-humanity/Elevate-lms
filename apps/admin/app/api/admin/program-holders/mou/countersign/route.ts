import { NextRequest } from 'next/server';
import { internalFetch } from '@/lib/api/internal-fetch';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { createClient } from '@/lib/supabase/server';
import { withAuth } from '@/lib/with-auth';
import { logger } from '@/lib/logger';
import { toErrorMessage } from '@/lib/safe';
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
    const supabase = await createClient();
    const body = await req.json();
    const { programHolderId, name, signatureDataUrl } = body || {};

    if (!programHolderId || !name || !signatureDataUrl) {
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
      .select('id, mou_status')
      .eq('id', programHolderId)
      .maybeSingle();

    if (holderError || !holder) {
      return new Response('Program holder not found', { status: 404 });
    }

    const path = `program_holders/${programHolderId}/admin_signature.png`;
    const { error: uploadError } = await serviceClient.storage
      .from('agreements')
      .upload(path, buffer, { contentType: 'image/png', upsert: true });

    if (uploadError) {
      logger.error('Upload error:', uploadError);
      return new Response('Failed to upload signature', { status: 500 });
    }

    const now = new Date().toISOString();
    const { data: updated, error } = await supabase
      .from('program_holders')
      .update({
        // mou_signed must move with mou_status: this route used to set
        // only the status, leaving holders who signed through the
        // signature table with mou_signed=false — the portal reads the
        // boolean, so they still showed as unsigned.
        mou_signed: true,
        mou_status: 'fully_executed',
        mou_admin_name: name,
        mou_admin_signed_at: now,
        mou_admin_sig_url: path,
      })
      .eq('id', programHolderId)
      .select(
        `id, name, payout_share, mou_status, mou_holder_name, mou_holder_signed_at,
         mou_holder_sig_url, mou_admin_name, mou_admin_signed_at, mou_admin_sig_url,
         mou_final_pdf_url`,
      )
      .maybeSingle();

    if (error) {
      logger.error('Update error:', error);
      return new Response(toErrorMessage(error), { status: 500 });
    }
    if (!updated) return new Response('Program holder not found after update', { status: 404 });

    const archiveEmail = process.env.MOU_ARCHIVE_EMAIL;
    if (archiveEmail) {
      try {
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
        await internalFetch(`${siteUrl}/api/email/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: archiveEmail,
            subject: `MOU Fully Executed: ${updated.name}`,
            html: `<p>MOU for program holder <strong>${updated.name}</strong> has been fully executed.</p>
              <p>Holder signed by: ${updated.mou_holder_name} on ${updated.mou_holder_signed_at}</p>
              <p>Admin signed by: ${updated.mou_admin_name} on ${updated.mou_admin_signed_at}</p>
              <p>Payout share: ${updated.payout_share}%</p>`,
          }),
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
