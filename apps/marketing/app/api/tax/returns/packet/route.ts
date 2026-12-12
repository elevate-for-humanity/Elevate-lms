import { NextRequest, NextResponse } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { deriveInterviewTriggers } from '@/lib/tax-software/paris-interview';
import { formsForTriggers } from '@/lib/tax-software/form-registry-2026';
import { buildPacket, buildReturnReview, PACKET_KINDS, type PacketKind } from '@/lib/tax-software/review';
import {
  canTransitionTracker,
  deriveTrackerState,
  withTrackerState,
} from '@/lib/tax-software/workspace';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Printable completion packets generated from the saved calculation:
 *  - review:   full-return review copy for the taxpayer's records
 *  - mail:     print/sign/mail packet (the workspace does not e-file)
 *  - form8879: preparer e-file handoff authorization summary; requires the
 *              workspace signature authorization first, and the preparer/ERO
 *              still completes the official IRS Form 8879.
 * No SSN or bank details are included in any packet.
 */
export async function GET(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const kindParam = req.nextUrl.searchParams.get('kind') ?? 'review';
  if (!(PACKET_KINDS as readonly string[]).includes(kindParam)) {
    return taxJson({ error: 'Choose a review, mail, or Form 8879 packet.' }, { status: 400 });
  }
  const kind = kindParam as PacketKind;
  const ctx = await requireOwnedTaxReturn(req.nextUrl.searchParams.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;

  const calculation = taxReturn.return_json?.calculation;
  if (!calculation?.lines) {
    return taxJson(
      { error: 'Calculate and review your return before downloading a packet.' },
      { status: 422 },
    );
  }
  const signedInWorkspace = taxReturn.return_json?.privateProfileComplete === true;
  if (kind === 'form8879' && !signedInWorkspace) {
    return taxJson(
      {
        error:
          'Save your taxpayer details and signature authorization before the Form 8879 preparer handoff.',
      },
      { status: 422 },
    );
  }

  const answers = taxReturn.return_json?.interview?.answers ?? {};
  const forms = formsForTriggers(deriveInterviewTriggers(answers)).map((form) => ({
    code: form.code,
    name: form.name,
  }));
  const packet = buildPacket(kind, {
    review: buildReturnReview(calculation),
    forms,
    generatedAt: new Date().toISOString(),
    signedInWorkspace,
  });

  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'packet_generated',
    detail: { kind },
  });
  if (kind === 'mail') {
    const current = deriveTrackerState(taxReturn.return_json);
    if (canTransitionTracker(current, 'packet_ready')) {
      await supabase
        .from('tax_returns')
        .update({
          return_json: withTrackerState(taxReturn.return_json, 'packet_ready', 'system'),
          updated_at: new Date().toISOString(),
        })
        .eq('id', taxReturn.id)
        .eq('created_by_user_id', user.id)
        .eq('service_type', 'self_file')
        .eq('updated_at', taxReturn.updated_at);
    }
  }

  const filename =
    kind === 'mail'
      ? 'print-sign-mail-packet.txt'
      : kind === 'form8879'
        ? 'form-8879-preparer-handoff.txt'
        : 'tax-return-review-copy.txt';
  return new NextResponse(packet, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Tax-Transmission-Status': 'not-submitted',
    },
  });
}
